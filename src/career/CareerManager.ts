import { VEHICLES } from '../data/vehicles';
import type { VehicleSpec } from '../data/VehicleSpec';
import { RIVALS, type RivalSpec } from '../data/rivals';
import { TOURNAMENTS, POINTS_BY_PLACE, type TournamentSpec } from '../data/tournaments';
import {
  CAREER_SAVE_VERSION,
  type CareerState,
  type OwnedCar,
  type RivalState,
  type StageEntry,
} from './CareerState';

/** Минимальный интерфейс хранилища — localStorage в браузере, заглушка в тестах. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Result {
  ok: boolean;
  /** Причина отказа для UI (по-русски). */
  reason?: string;
}

/** Параметры дуэли «Ключ на капот», зафиксированные при её старте. */
export interface DuelSetup {
  rival: RivalSpec;
  stakeCarUid: string;
  stakeSpec: VehicleSpec;
  prizeSpec: VehicleSpec;
  prizeHealth: number;
  laps: number;
  /** Побочная ставка деньгами (0 — без неё). Списывается только при проигрыше. */
  sideBet: number;
  /** Эталонное время соперника на всю дистанцию (с). */
  targetTime: number;
}

export interface DuelOutcome {
  won: boolean;
  moneyDelta: number;
  carGained: OwnedCar | null;
  carLostSpecId: string | null;
  /** > 0, если гараж был полон и выигранную машину сразу выкупил салон. */
  prizeSoldFor: number;
  bankrupt: boolean;
}

/** Итог этапа турнира — для экрана результатов. */
export interface StageReport {
  tournament: TournamentSpec;
  stageIndex: number;
  entries: StageEntry[];
  playerPlace: number;
  prize: number;
  /** Заполнено после последнего этапа. */
  final: { standings: { driver: string; points: number }[]; place: number; prize: number } | null;
}

export const SAVE_KEY = 'risk99.career.v1';
/** Временно $70k: в каталоге 2 машины по ~$60k. Пересчитать при появлении полного каталога. */
export const STARTING_MONEY = 70_000;
export const STARTING_GARAGE_SLOTS = 2;
export const REPAIR_LABOR_FEE = 150;
/** Доля цены, которую даёт выкуп машины (дальше умножается на её прочность). */
export const SELL_PRICE_RATIO = 0.55;
export const DUEL_LAPS = 2;

function makeUid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `car-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const roundTo10 = (v: number): number => Math.round(v / 10) * 10;
const fmt = (v: number): string => '$' + Math.round(v).toLocaleString('ru-RU');
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/**
 * Вся экономика карьеры. Любое изменение CareerState идёт через методы этого класса,
 * каждый успешный метод сам сохраняет состояние. Ink только читает значения и
 * сообщает выборы игрока — денежная логика здесь, в одном месте.
 */
export class CareerManager {
  private _state: CareerState;
  private readonly listeners = new Set<(s: Readonly<CareerState>) => void>();

  constructor(
    private readonly storage: StorageLike | null = typeof localStorage !== 'undefined' ? localStorage : null,
    private readonly catalog: readonly VehicleSpec[] = VEHICLES,
    private readonly rivals: readonly RivalSpec[] = RIVALS,
    private readonly tournaments: readonly TournamentSpec[] = TOURNAMENTS,
  ) {
    this._state = this.load() ?? this.createNew();
  }

  get state(): Readonly<CareerState> {
    return this._state;
  }

  onChange(cb: (s: Readonly<CareerState>) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // ---------------------------------------------------------------- справочники

  getSpec(specId: string): VehicleSpec {
    const s = this.catalog.find((v) => v.id === specId);
    if (!s) throw new Error(`[Career] неизвестная машина: ${specId}`);
    return s;
  }

  getRival(rivalId: string): RivalSpec {
    const r = this.rivals.find((v) => v.id === rivalId);
    if (!r) throw new Error(`[Career] неизвестный соперник: ${rivalId}`);
    return r;
  }

  getOwnedCar(uid: string): OwnedCar | undefined {
    return this._state.garage.find((c) => c.uid === uid);
  }

  get activeCar(): OwnedCar | undefined {
    return this._state.activeCarUid ? this.getOwnedCar(this._state.activeCarUid) : undefined;
  }

  /** Каталог салона. */
  get dealerCars(): readonly VehicleSpec[] {
    return this.catalog;
  }

  get cheapestPrice(): number {
    return Math.min(...this.catalog.map((v) => v.price));
  }

  // ---------------------------------------------------------------- сохранение

  private createNew(): CareerState {
    const rivals: Record<string, RivalState> = {};
    for (const r of this.rivals) {
      rivals[r.id] = {
        id: r.id,
        respect: 0,
        carSpecId: r.startingCarId,
        carHealth: r.startingCarHealth,
        duelsWonByPlayer: 0,
        duelsLostByPlayer: 0,
      };
    }
    return {
      version: CAREER_SAVE_VERSION,
      money: STARTING_MONEY,
      garageSlots: STARTING_GARAGE_SLOTS,
      garage: [],
      activeCarUid: null,
      rivals,
      stats: {
        racesStarted: 0, duelsWon: 0, duelsLost: 0, carsWon: 0, carsLost: 0, moneySpentOnRepairs: 0,
        tournamentsEntered: 0, tournamentsWon: 0, prizeMoneyTotal: 0,
      },
      tournament: null,
      bankrupt: false,
    };
  }

  private load(): CareerState | null {
    if (!this.storage) return null;
    const raw = this.storage.getItem(SAVE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as CareerState;
      if (parsed.version !== CAREER_SAVE_VERSION || !Array.isArray(parsed.garage) || typeof parsed.money !== 'number') {
        throw new Error(`неподдерживаемая версия сохранения: ${String(parsed.version)}`);
      }
      // Соперники, добавленные после создания сохранения, получают стартовое состояние.
      const fresh = this.createNew();
      for (const id of Object.keys(fresh.rivals)) parsed.rivals[id] ??= fresh.rivals[id];
      // Старые сохранения: соперник, оставшийся без машины, возвращается за реваншем.
      for (const rs of Object.values(parsed.rivals)) {
        if (!rs.carSpecId || !this.catalog.some((v) => v.id === rs.carSpecId)) {
          rs.carSpecId = this.rivalReplacementCar(this.getRival(rs.id).startingCarId);
          rs.carHealth = 100;
        }
      }
      parsed.tournament ??= null;
      if (parsed.tournament && !this.tournaments.some((t) => t.id === parsed.tournament!.id)) parsed.tournament = null;
      // Машины, которых больше нет в каталоге, убираем, чтобы не падать при загрузке.
      parsed.garage = parsed.garage.filter((c) => this.catalog.some((v) => v.id === c.specId));
      if (parsed.activeCarUid && !parsed.garage.some((c) => c.uid === parsed.activeCarUid)) {
        parsed.activeCarUid = parsed.garage[0]?.uid ?? null;
      }
      console.info(`[Career] сохранение загружено: $${parsed.money}, машин ${parsed.garage.length}`);
      return parsed;
    } catch (e) {
      console.warn('[Career] сохранение повреждено, начата новая карьера. Копия: ' + SAVE_KEY + '.corrupt', e);
      this.storage.setItem(SAVE_KEY + '.corrupt', raw);
      return null;
    }
  }

  private commit(): void {
    if (this.storage) this.storage.setItem(SAVE_KEY, JSON.stringify(this._state));
    for (const cb of this.listeners) cb(this._state);
  }

  /** Начать карьеру заново (сохранение перезаписывается). */
  reset(): void {
    this._state = this.createNew();
    this.commit();
    console.info('[Career] новая карьера');
  }

  // ---------------------------------------------------------------- гараж и салон

  canBuy(specId: string): Result {
    const spec = this.getSpec(specId);
    if (this._state.bankrupt) return { ok: false, reason: 'Карьера окончена — банкротство' };
    if (this._state.garage.length >= this._state.garageSlots) return { ok: false, reason: 'Гараж заполнен' };
    if (this._state.money < spec.price) return { ok: false, reason: `Не хватает ${fmt(spec.price - this._state.money)}` };
    return { ok: true };
  }

  buyCar(specId: string): Result & { car?: OwnedCar } {
    const check = this.canBuy(specId);
    if (!check.ok) return check;
    const spec = this.getSpec(specId);
    const car: OwnedCar = { uid: makeUid(), specId, health: 100, acquiredBy: 'purchase' };
    this._state.money -= spec.price;
    this._state.garage.push(car);
    this._state.activeCarUid ??= car.uid;
    this.commit();
    console.info(`[Career] куплена ${spec.brand} ${spec.model} за $${spec.price}, остаток $${this._state.money}`);
    return { ok: true, car };
  }

  /** Стоимость выкупа машины салоном. */
  sellValue(uid: string): number {
    const car = this.getOwnedCar(uid);
    if (!car) return 0;
    return this.resaleValue(this.getSpec(car.specId), car.health);
  }

  /** Цена выкупа салоном: 55% цены × (0.4 + 0.6 · прочность). */
  private resaleValue(spec: VehicleSpec, health: number): number {
    return roundTo10(spec.price * SELL_PRICE_RATIO * (0.4 + 0.6 * (health / 100)));
  }

  sellCar(uid: string): Result {
    const car = this.getOwnedCar(uid);
    if (!car) return { ok: false, reason: 'Машины нет в гараже' };
    if (this._state.tournament?.carUid === uid) return { ok: false, reason: 'Машина заявлена на турнир' };
    const value = this.sellValue(uid);
    this._state.money += value;
    this.removeFromGarage(uid);
    this.updateBankruptcy();
    this.commit();
    console.info(`[Career] продана машина за $${value}`);
    return { ok: true };
  }

  setActiveCar(uid: string): Result {
    if (!this.getOwnedCar(uid)) return { ok: false, reason: 'Машины нет в гараже' };
    this._state.activeCarUid = uid;
    this.commit();
    return { ok: true };
  }

  /**
   * Стоимость ремонта: фикс. работа + доля полной стоимости ремонта по % повреждений.
   * cost = 150 + repairCostFull · (100 − health) / 100, округление до $10; целая машина — $0.
   */
  repairCost(uid: string): number {
    const car = this.getOwnedCar(uid);
    if (!car || car.health >= 100) return 0;
    const spec = this.getSpec(car.specId);
    return roundTo10(REPAIR_LABOR_FEE + spec.repairCostFull * ((100 - car.health) / 100));
  }

  repairCar(uid: string): Result {
    const car = this.getOwnedCar(uid);
    if (!car) return { ok: false, reason: 'Машины нет в гараже' };
    const cost = this.repairCost(uid);
    if (cost === 0) return { ok: false, reason: 'Ремонт не нужен' };
    if (this._state.money < cost) return { ok: false, reason: `Не хватает ${fmt(cost - this._state.money)}` };
    this._state.money -= cost;
    this._state.stats.moneySpentOnRepairs += cost;
    car.health = 100;
    this.commit();
    console.info(`[Career] ремонт за $${cost}, остаток $${this._state.money}`);
    return { ok: true };
  }

  /** Записать прочность машины после заезда. */
  applyRaceDamage(uid: string, health: number): void {
    const car = this.getOwnedCar(uid);
    if (!car) return;
    car.health = clamp(Math.round(health), 0, 100);
    this.commit();
  }

  // ---------------------------------------------------------------- «Ключ на капот»

  /**
   * Эталонное время соперника:
   * — злость (respect < 0) ускоряет до −8%;
   * — каждая победа игрока над ним ускоряет ещё на 3% (до −15%) — реванш сложнее, фармить невыгодно.
   */
  duelTargetTime(rivalId: string, laps = DUEL_LAPS, respectDelta = 0): number {
    const rival = this.getRival(rivalId);
    const rs = this._state.rivals[rivalId];
    const respect = clamp((rs?.respect ?? 0) + respectDelta, -100, 100);
    const anger = clamp(-respect, 0, 100) / 100;
    const skill = Math.max(0.85, 1 - 0.03 * (rs?.duelsWonByPlayer ?? 0));
    return Math.round(rival.targetLapTime * laps * (1 - 0.08 * anger) * skill * 10) / 10;
  }

  /** Машина, на которой проигравший соперник возвращается за реваншем (другая модель, если есть). */
  private rivalReplacementCar(lostSpecId: string): string {
    return (this.catalog.find((v) => v.id !== lostSpecId) ?? this.getSpec(lostSpecId)).id;
  }

  canStartDuel(rivalId: string, stakeUid: string): Result {
    if (this._state.bankrupt) return { ok: false, reason: 'Карьера окончена — банкротство' };
    const rs = this._state.rivals[rivalId];
    if (!rs || !rs.carSpecId) return { ok: false, reason: 'Сопернику нечего поставить' };
    const car = this.getOwnedCar(stakeUid);
    if (!car) return { ok: false, reason: 'Выбери машину для ставки' };
    if (this._state.tournament?.carUid === stakeUid) return { ok: false, reason: 'Машина заявлена на турнир' };
    if (car.health <= 0) return { ok: false, reason: 'Машина разбита — сначала ремонт' };
    return { ok: true };
  }

  /** Максимальная побочная ставка деньгами, доступная игроку (для Ink). */
  maxSideBet(): number {
    return Math.max(0, Math.min(10_000, Math.floor(this._state.money / 1000) * 1000));
  }

  /** Зафиксировать условия дуэли (машины, время). Состояние не меняется до resolveDuel. */
  prepareDuel(rivalId: string, stakeUid: string, sideBet = 0): Result & { setup?: DuelSetup } {
    const check = this.canStartDuel(rivalId, stakeUid);
    if (!check.ok) return check;
    const rs = this._state.rivals[rivalId];
    const car = this.getOwnedCar(stakeUid)!;
    const bet = clamp(Math.floor(sideBet), 0, this.maxSideBet());
    return {
      ok: true,
      setup: {
        rival: this.getRival(rivalId),
        stakeCarUid: stakeUid,
        stakeSpec: this.getSpec(car.specId),
        prizeSpec: this.getSpec(rs.carSpecId!),
        prizeHealth: rs.carHealth,
        laps: DUEL_LAPS,
        sideBet: bet,
        targetTime: this.duelTargetTime(rivalId),
      },
    };
  }

  /** Отношение соперника после диалога (Ink сообщает изменение). */
  adjustRespect(rivalId: string, delta: number): void {
    const rs = this._state.rivals[rivalId];
    if (!rs || delta === 0) return;
    rs.respect = clamp(rs.respect + delta, -100, 100);
    this.commit();
  }

  /**
   * Итог дуэли: победитель забирает машину проигравшего навсегда.
   * Побочная ставка: при победе игрок получает её, при проигрыше платит.
   * @param stakeHealthAfter прочность машины игрока после заезда (уходит сопернику или остаётся)
   */
  resolveDuel(setup: DuelSetup, won: boolean, stakeHealthAfter: number): DuelOutcome {
    const st = this._state;
    const rs = st.rivals[setup.rival.id];
    st.stats.racesStarted++;
    let carGained: OwnedCar | null = null;
    let carLostSpecId: string | null = null;
    let moneyDelta = 0;

    let prizeSoldFor = 0;
    if (won) {
      // Своя машина остаётся с полученными повреждениями
      const own = this.getOwnedCar(setup.stakeCarUid);
      if (own) own.health = clamp(Math.round(stakeHealthAfter), 0, 100);
      if (st.garage.length < st.garageSlots) {
        carGained = { uid: makeUid(), specId: setup.prizeSpec.id, health: setup.prizeHealth, acquiredBy: 'duel' };
        st.garage.push(carGained);
      } else {
        // Гараж полон — выигранную машину сразу выкупает салон.
        prizeSoldFor = this.resaleValue(setup.prizeSpec, setup.prizeHealth);
      }
      moneyDelta = setup.sideBet + prizeSoldFor;
      // Соперник возвращается за реваншем на другой машине (целой).
      rs.carSpecId = this.rivalReplacementCar(setup.prizeSpec.id);
      rs.carHealth = 100;
      rs.duelsWonByPlayer++;
      st.stats.duelsWon++;
      st.stats.carsWon++;
    } else {
      const own = this.getOwnedCar(setup.stakeCarUid);
      if (own) {
        carLostSpecId = own.specId;
        // Соперник забирает машину игрока (в его гараже — одна машина: старую он «продаёт»).
        rs.carSpecId = own.specId;
        rs.carHealth = clamp(Math.round(stakeHealthAfter), 0, 100);
        this.removeFromGarage(own.uid);
      }
      moneyDelta = -setup.sideBet;
      rs.duelsLostByPlayer++;
      st.stats.duelsLost++;
      st.stats.carsLost++;
    }
    st.money = Math.max(0, st.money + moneyDelta);
    this.updateBankruptcy();
    this.commit();
    console.info(
      `[Career] «Ключ на капот» vs ${setup.rival.name}: ${won ? 'ПОБЕДА' : 'поражение'}, ` +
      `деньги ${moneyDelta >= 0 ? '+' : ''}${moneyDelta}, банкрот: ${st.bankrupt}`,
    );
    return { won, moneyDelta, carGained, carLostSpecId, prizeSoldFor, bankrupt: st.bankrupt };
  }

  // ---------------------------------------------------------------- турниры

  get tournamentList(): readonly TournamentSpec[] {
    return this.tournaments;
  }

  getTournament(id: string): TournamentSpec {
    const t = this.tournaments.find((v) => v.id === id);
    if (!t) throw new Error(`[Career] неизвестный турнир: ${id}`);
    return t;
  }

  canEnterTournament(id: string, carUid: string | undefined): Result {
    const t = this.getTournament(id);
    if (this._state.bankrupt) return { ok: false, reason: 'Карьера окончена — банкротство' };
    if (this._state.tournament) return { ok: false, reason: 'Уже идёт другой турнир' };
    const car = carUid ? this.getOwnedCar(carUid) : undefined;
    if (!car) return { ok: false, reason: 'Нужна машина' };
    const spec = this.getSpec(car.specId);
    if (spec.class !== t.carClass) return { ok: false, reason: `Только класс ${t.carClass}` };
    if (car.health <= 0) return { ok: false, reason: 'Машина разбита — сначала ремонт' };
    if (this._state.money < t.entryFee) return { ok: false, reason: `Взнос ${fmt(t.entryFee)}` };
    return { ok: true };
  }

  enterTournament(id: string, carUid: string): Result {
    const check = this.canEnterTournament(id, carUid);
    if (!check.ok) return check;
    const t = this.getTournament(id);
    this._state.money -= t.entryFee;
    this._state.tournament = { id, carUid, stage: 0, results: [], prizeMoney: 0 };
    this._state.stats.tournamentsEntered = (this._state.stats.tournamentsEntered ?? 0) + 1;
    this.commit();
    console.info(`[Career] заявка на «${t.name}», взнос $${t.entryFee}`);
    return { ok: true };
  }

  /** Время соперника-эталона на этапе: круг × круги × детерминированный разброс ±1.2%. */
  ghostStageTime(t: TournamentSpec, driverIndex: number, stage: number): number {
    const spread = (((driverIndex * 7 + stage * 3) % 5) - 2) * 0.006;
    return Math.round(t.field[driverIndex].lapTime * t.stages[stage] * (1 + spread) * 100) / 100;
  }

  /** Лучшее время соперников на текущем этапе (для HUD). */
  currentStageLeader(): { name: string; time: number } | null {
    const tp = this._state.tournament;
    if (!tp) return null;
    const t = this.getTournament(tp.id);
    let best: { name: string; time: number } | null = null;
    t.field.forEach((g, i) => {
      const time = this.ghostStageTime(t, i, tp.stage);
      if (!best || time < best.time) best = { name: g.name, time };
    });
    return best;
  }

  canRunTournamentStage(): Result {
    const tp = this._state.tournament;
    if (!tp) return { ok: false, reason: 'Нет активного турнира' };
    const car = this.getOwnedCar(tp.carUid);
    if (!car) return { ok: false, reason: 'Машины турнира нет в гараже' };
    if (car.health <= 0) return { ok: false, reason: 'Машина разбита — отремонтируй или снимись' };
    return { ok: true };
  }

  /** Очки по всем прошедшим этапам, по убыванию. */
  tournamentStandings(): { driver: string; points: number }[] {
    const tp = this._state.tournament;
    if (!tp) return [];
    const t = this.getTournament(tp.id);
    const sum = new Map<string, number>([['player', 0], ...t.field.map((g) => [g.name, 0] as [string, number])]);
    for (const stage of tp.results) for (const e of stage) sum.set(e.driver, (sum.get(e.driver) ?? 0) + e.points);
    return [...sum.entries()]
      .map(([driver, points]) => ({ driver, points }))
      .sort((a, b) => b.points - a.points || Number(b.driver === 'player') - Number(a.driver === 'player'));
  }

  /**
   * Записать этап: место по времени (не финишировал — последний), приз за 1–3 место,
   * урон машины. После последнего этапа — приз по очкам и закрытие турнира.
   */
  recordTournamentStage(time: number | null, healthAfter: number): StageReport {
    const tp = this._state.tournament;
    if (!tp) throw new Error('[Career] нет активного турнира');
    const t = this.getTournament(tp.id);
    const stageIndex = tp.stage;

    const raw: { driver: string; time: number | null }[] = [
      { driver: 'player', time },
      ...t.field.map((g, i) => ({ driver: g.name, time: this.ghostStageTime(t, i, stageIndex) })),
    ];
    raw.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
    const entries: StageEntry[] = raw.map((r, i) => ({
      driver: r.driver,
      time: r.time,
      place: i + 1,
      points: r.time === null ? 0 : POINTS_BY_PLACE[i] ?? 0,
    }));
    const playerPlace = entries.find((e) => e.driver === 'player')!.place;
    const prize = time !== null && playerPlace <= 3 ? t.stagePrizes[playerPlace - 1] : 0;

    tp.results.push(entries);
    tp.stage++;
    tp.prizeMoney += prize;
    this._state.money += prize;
    this._state.stats.racesStarted++;
    this._state.stats.prizeMoneyTotal = (this._state.stats.prizeMoneyTotal ?? 0) + prize;
    const car = this.getOwnedCar(tp.carUid);
    if (car) car.health = clamp(Math.round(healthAfter), 0, 100);

    let final: StageReport['final'] = null;
    if (tp.stage >= t.stages.length) {
      const standings = this.tournamentStandings();
      const place = standings.findIndex((s) => s.driver === 'player') + 1;
      const finalPrize = place <= 3 ? t.overallPrizes[place - 1] : 0;
      this._state.money += finalPrize;
      this._state.stats.prizeMoneyTotal = (this._state.stats.prizeMoneyTotal ?? 0) + finalPrize;
      if (place === 1) this._state.stats.tournamentsWon = (this._state.stats.tournamentsWon ?? 0) + 1;
      final = { standings, place, prize: finalPrize };
      this._state.tournament = null;
      console.info(`[Career] «${t.name}» завершён: ${place}-е место, приз $${finalPrize}`);
    }
    this.commit();
    console.info(`[Career] этап ${stageIndex + 1}: ${playerPlace}-е место, приз $${prize}`);
    return { tournament: t, stageIndex, entries, playerPlace, prize, final };
  }

  /** Сняться с турнира: взнос не возвращается, полученные призы остаются. */
  withdrawTournament(): void {
    if (!this._state.tournament) return;
    this._state.tournament = null;
    this.commit();
    console.info('[Career] снялся с турнира');
  }

  // ---------------------------------------------------------------- служебное

  private removeFromGarage(uid: string): void {
    this._state.garage = this._state.garage.filter((c) => c.uid !== uid);
    if (this._state.activeCarUid === uid) this._state.activeCarUid = this._state.garage[0]?.uid ?? null;
  }

  private updateBankruptcy(): void {
    this._state.bankrupt = this._state.garage.length === 0 && this._state.money < this.cheapestPrice;
  }
}
