import * as THREE from 'three';
import { GameLoop } from './GameLoop';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { Car, type CarControls } from '../physics/Car';
import { TestTrack } from '../track/TestTrack';
import { SplineTrack } from '../track/SplineTrack';
import type { RaceTrack } from '../track/RaceTrack';
import { TRACKS } from '../data/tracks';
import { InputManager, type PlayerIndex } from '../input/InputManager';
import { SceneRenderer } from '../render/SceneRenderer';
import { SplitScreen } from '../render/SplitScreen';
import { ChaseCamera } from '../render/ChaseCamera';
import { CarModel } from '../render/CarModel';
import { AudioManager, type EngineSource } from '../audio/AudioManager';
import { Hud } from '../ui/Hud';
import { RaceHud } from '../ui/RaceHud';
import { RaceSession } from '../race/RaceSession';
import type { VehicleSpec } from '../data/VehicleSpec';
import { AIDriver } from '../ai/AIDriver';
import { TRAFFIC_VEHICLES } from '../data/traffic';
import { logger } from '../debug/Logger';
import { applyWallAssist } from '../physics/WallAssist';
import { updateSlipstream } from '../physics/Slipstream';

export interface SessionCar {
  spec: VehicleSpec;
  /** Прочность на старте (из гаража карьеры или 100 для тест-драйва). */
  health: number;
}

export interface SessionConfig {
  /** free — тест-драйв (выход по Esc, F5-ремонт); race — заезд на время (дуэль, этап турнира), F5 отключён. */
  kind: 'free' | 'race';
  cars: SessionCar[];
  laps?: number;
  /** Соперники на трассе (только для race). */
  opponents?: SessionOpponent[];
  /** Игроки стартуют за соперниками (турнир); иначе — в первом ряду (дуэль). */
  playersAtBack?: boolean;
  /** Сразу включить сплит-скрин (нужно ≥ 2 машин). */
  twoPlayers?: boolean;
  /** Трасса заезда (id из TRACKS или 'polygon'); по умолчанию полигон. */
  trackId?: string;
  /** Гражданский трафик: число машин (половина — по ходу, половина — навстречу). */
  traffic?: number;
}

export interface SessionOpponent {
  name: string;
  spec: VehicleSpec;
  /** Уровень 0..1 → допустимое боковое ускорение ИИ: 14 + (spec.aiMaxLateral − 14)·skill. */
  skill: number;
}

interface AICar {
  car: Car;
  model: CarModel;
  engine: EngineSource;
  driver: AIDriver;
  /** Имя соперника-гонщика; у трафика — null. */
  racerName: string | null;
}

/** Строка итоговой таблицы заезда. */
export interface FieldResult {
  /** 'player' для P1, 'player2' для P2, иначе имя соперника. */
  driver: string;
  /** Финишное или расчётное время; null — сход. */
  time: number | null;
  /** true — время расчётное (соперник ещё ехал, когда игрок закончил). */
  projected: boolean;
}

export interface SessionResult {
  /** true — дистанция пройдена (для free — всегда false). */
  completed: boolean;
  time: number | null;
  lapTimes: number[];
  /** Прочность каждой машины на финише. */
  healths: number[];
  /** Все участники заезда (игроки и соперники) — для мест. Пусто в тест-драйве. */
  field: FieldResult[];
}

interface ActiveSession {
  cfg: SessionConfig;
  cars: Car[];
  models: CarModel[];
  engines: EngineSource[];
  race: RaceSession | null;
  ai: AICar[];
  resolve: (r: SessionResult) => void;
  /** Последние команды игроков — для телеметрии. */
  lastControls: CarControls[];
  /** Автопилот машины P1 после финиша (чтобы не стоять поперёк трассы). */
  coolDown: AIDriver | null;
  /** Обратный отсчёт до закрытия после финиша/поломки (с). */
  endTimer: number | null;
  result: SessionResult | null;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const round2 = (v: number): number => Math.round(v * 100) / 100;
const IDLE_CONTROLS: CarControls = { throttle: 0, brake: 0, steer: 0, handbrake: true };
const HELP_FREE = 'R/Y — на колёса · Space — ручник · M — звук · F5 — ремонт · Esc — в гараж';
const HELP_DUEL = 'R/Y — на колёса · Space — ручник · M — звук';

/** Связывает все подсистемы. Машины создаются на время заезда (startSession). */
export class Game {
  private readonly loop: GameLoop;
  private readonly physics: PhysicsWorld;
  private readonly sceneRenderer: SceneRenderer;
  private readonly split: SplitScreen;
  private readonly input = new InputManager();
  private readonly audio = new AudioManager();
  private readonly chaseCams: [ChaseCamera, ChaseCamera] = [new ChaseCamera(), new ChaseCamera()];
  private readonly hud: Hud;
  private readonly raceHud: RaceHud;
  /** Все трассы стоят в одном мире физики (разнесены); активная — для текущего заезда. */
  private readonly tracks = new Map<string, RaceTrack>();
  private track: RaceTrack;
  private session: ActiveSession | null = null;
  private idleAngle = 0;
  private telemetryTimer = 0;
  private aiTelemetryToggle = false;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpRot = new THREE.Quaternion();

  constructor(container: HTMLElement) {
    this.loop = new GameLoop({
      fixedUpdate: (dt) => this.fixedUpdate(dt),
      render: (dt, alpha) => this.render(dt, alpha),
    }, 120);

    this.physics = new PhysicsWorld(this.loop.fixedDt);
    this.sceneRenderer = new SceneRenderer(container);

    const polygon = new TestTrack(this.physics.world);
    this.tracks.set(polygon.id, polygon);
    for (const spec of TRACKS) this.tracks.set(spec.id, new SplineTrack(this.physics.world, spec));
    for (const t of this.tracks.values()) this.sceneRenderer.scene.add(t.group);
    this.track = polygon;
    this.sceneRenderer.focusOn(polygon.center, polygon.radius, polygon.skyColor);

    this.split = new SplitScreen(this.sceneRenderer.renderer, [this.chaseCams[0].camera, this.chaseCams[1].camera]);
    this.hud = new Hud(container, {
      onToggleSplit: () => this.toggleSplit(),
      onToggleOrientation: () => this.split.toggleOrientation(),
    });
    this.raceHud = new RaceHud(container);

    // Для отладки из консоли: __game.cars[0].damage.health = 20
    (window as unknown as { __game: Game }).__game = this;
  }

  start(): void {
    this.loop.start();
  }

  /** Трассы для меню. */
  get trackList(): { id: string; name: string }[] {
    return [...this.tracks.values()].map((t) => ({ id: t.id, name: t.name }));
  }

  get inSession(): boolean {
    return this.session !== null;
  }

  /** Машины текущего заезда (для отладки из консоли). */
  get cars(): Car[] {
    return this.session?.cars ?? [];
  }

  /** Начать заезд. Promise завершается по финишу/поломке (duel) или по Esc (free). */
  startSession(cfg: SessionConfig): Promise<SessionResult> {
    if (this.session) this.endSession();
    this.track = this.tracks.get(cfg.trackId ?? 'polygon') ?? this.tracks.get('polygon')!;
    this.sceneRenderer.focusOn(this.track.center, this.track.radius, this.track.skyColor);
    return new Promise((resolve) => {
      const cars: Car[] = [];
      const models: CarModel[] = [];
      const engines: EngineSource[] = [];
      const opponents = cfg.kind === 'race' ? cfg.opponents ?? [] : [];
      const playerSlot = (i: number): number => (cfg.playersAtBack ? opponents.length + i : i);
      const opponentSlot = (i: number): number => (cfg.playersAtBack ? i : cfg.cars.length + i);
      cfg.cars.forEach((sc, i) => {
        const spawn = this.track.spawns[playerSlot(i)];
        const car = new Car(this.physics.world, sc.spec, spawn.position, spawn.yaw);
        car.damage.setInitialHealth(sc.health);
        const model = new CarModel(car);
        this.sceneRenderer.scene.add(model.root);
        cars.push(car);
        models.push(model);
        engines.push(this.audio.createEngineSource());
        this.chaseCams[i].snap();
      });
      const racers = opponents.map((o, i) => this.spawnRacer(o, opponentSlot(i)));
      const race = cfg.kind === 'race' ? new RaceSession(this.track, cars.length + racers.length, cfg.laps ?? 2) : null;
      const ai = [...racers, ...this.spawnTraffic(cfg.traffic ?? 0)];
      const everyone = [...cars, ...ai.map((a) => a.car)];
      for (const a of ai) a.driver.setOthers(everyone);
      this.session = {
        cfg, cars, models, engines, race, ai, resolve, endTimer: null, result: null,
        lastControls: cars.map(() => IDLE_CONTROLS), coolDown: null,
      };
      this.split.setSinglePlayer();
      if (cfg.twoPlayers && cars.length >= 2) this.split.toggleTwoPlayer();
      this.hud.setCars(cars);
      this.hud.setHelp(cfg.kind === 'free' ? HELP_FREE : HELP_DUEL);
      this.hud.setVisible(true);
      this.raceHud.hide();
      console.info(`[Game] заезд «${cfg.kind}»: ${cfg.cars.map((c) => `${c.spec.brand} ${c.spec.model} (${c.health}%)`).join(', ')}`);
      logger.event('session.start', {
        kind: cfg.kind, track: this.track.id, laps: cfg.laps ?? null, playersAtBack: cfg.playersAtBack ?? false,
        opponents: opponents.map((o) => ({ name: o.name, spec: o.spec.id, skill: o.skill })),
        traffic: cfg.traffic ?? 0, cars: cfg.cars.map((c) => ({ spec: c.spec.id, health: c.health })),
      });
    });
  }

  private endSession(): void {
    const s = this.session;
    if (!s) return;
    const result: SessionResult = s.result ?? {
      completed: false,
      time: null,
      lapTimes: s.race?.racers[0].lapTimes ?? [],
      healths: s.cars.map((c) => c.damage.health),
      field: [],
    };
    logger.event('session.end', {
      kind: s.cfg.kind, completed: result.completed, time: result.time, lapTimes: result.lapTimes, field: result.field,
      healths: result.healths.map((h) => Math.round(h)), elapsed: s.race ? Math.round(s.race.elapsed * 100) / 100 : null,
    });
    s.cars.forEach((c) => c.dispose(this.physics.world));
    s.models.forEach((m) => m.dispose());
    s.engines.forEach((e) => this.audio.removeSource(e));
    for (const a of s.ai) {
      a.car.dispose(this.physics.world);
      a.model.dispose();
      this.audio.removeSource(a.engine);
    }
    this.session = null;
    this.split.setSinglePlayer();
    this.hud.setVisible(false);
    this.raceHud.hide();
    s.resolve(result);
  }

  /** С кем столкнулась машина: ближайшая машина в пределах 5.5 м, иначе борт. */
  private impactPartner(car: Car, s: ActiveSession): string {
    let best = 5.5;
    let who = 'борт';
    s.cars.forEach((c, i) => {
      if (c === car) return;
      const d = c.currPos.distanceTo(car.currPos);
      if (d < best) { best = d; who = i === 0 ? 'P1' : 'P2'; }
    });
    for (const a of s.ai) {
      if (a.car === car) continue;
      const d = a.car.currPos.distanceTo(car.currPos);
      if (d < best) { best = d; who = a.racerName ?? `трафик ${a.car.spec.model}`; }
    }
    return who;
  }

  /** Соперник-гонщик на месте стартовой решётки. */
  private spawnRacer(o: SessionOpponent, slot: number): AICar {
    const spawn = this.track.spawns[slot];
    const car = new Car(this.physics.world, o.spec, spawn.position, spawn.yaw);
    const aLat = 14 + (o.spec.aiMaxLateral - 14) * o.skill;
    const driver = new AIDriver(car, this.track, {
      laneOffset: this.track.racingLineOffset ?? 0,
      cruiseKmh: 400,
      direction: 1,
      maxLateralAccel: aLat,
      brakeDecel: Math.min(12, aLat * 0.4),
    });
    const model = new CarModel(car);
    this.sceneRenderer.scene.add(model.root);
    return { car, model, engine: this.audio.createEngineSource(), driver, racerName: o.name };
  }

  /** Итоговая таблица: игроки, затем соперники в порядке RaceSession. */
  private buildField(s: ActiveSession): FieldResult[] {
    const race = s.race;
    if (!race) return [];
    const names = [...s.cars.map((_, i) => (i === 0 ? 'player' : 'player2')), ...s.ai.filter((a) => a.racerName).map((a) => a.racerName!)];
    const wrecked = [...s.cars, ...s.ai.filter((a) => a.racerName).map((a) => a.car)].map((c) => c.damage.wrecked);
    return names.map((driver, i) => {
      const r = race.racers[i];
      const time = r.finished ? r.finishTime : wrecked[i] ? null : race.projectedTime(i);
      return { driver, time, projected: !r.finished && time !== null };
    });
  }

  /** Трафик равномерно по кругу: чётные — по ходу (правая полоса), нечётные — навстречу. */
  private spawnTraffic(count: number): AICar[] {
    const out: AICar[] = [];
    const lane = this.track.roadHalfWidth * 0.5;
    for (let i = 0; i < count; i++) {
      const spec = TRAFFIC_VEHICLES[i % TRAFFIC_VEHICLES.length];
      const direction: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const car = new Car(this.physics.world, spec, new THREE.Vector3(0, 5, 0));
      const driver = new AIDriver(car, this.track, {
        laneOffset: lane,
        cruiseKmh: direction === 1 ? 70 : 60,
        direction,
        maxLateralAccel: 3.5,
      });
      driver.placeAt(0.12 + (0.8 * i) / Math.max(1, count)); // старт игроков (~0.98) свободен
      const model = new CarModel(car);
      this.sceneRenderer.scene.add(model.root);
      out.push({ car, model, engine: this.audio.createEngineSource(), driver, racerName: null });
    }
    if (count > 0) console.info(`[Game] трафик: ${count} машин`);
    return out;
  }

  /** Переставить сломавшуюся машину трафика туда, где её не видно игрокам (≥ 120 м). */
  private respawnTraffic(a: AICar, players: Car[]): void {
    logger.event('traffic.respawn', { spec: a.car.spec.id, wrecked: a.car.damage.wrecked, x: round1(a.car.currPos.x), z: round1(a.car.currPos.z) });
    for (let tries = 0; tries < 12; tries++) {
      const p = Math.random();
      const pos = this.track.sampleAt(p).position;
      if (players.every((c) => c.currPos.distanceTo(pos) > 120)) {
        a.driver.placeAt(p);
        a.car.damage.repair();
        return;
      }
    }
  }

  private toggleSplit(): void {
    if (!this.session || this.session.cars.length < 2) return; // второму игроку нужна машина
    this.split.toggleTwoPlayer();
  }

  private fixedUpdate(dt: number): void {
    const s = this.session;
    if (!s) {
      this.physics.step();
      return;
    }
    const splitActive = this.split.activeCount === 2;
    const frozen = s.race !== null && s.race.phase === 'countdown';
    updateSlipstream([...s.cars, ...s.ai.map((a) => a.car)]);
    const finished = s.endTimer !== null;
    for (let i = 0; i < s.cars.length; i++) {
      const controlled = (i === 0 || splitActive) && !frozen && !finished;
      let c = controlled ? this.input.getControls(i as PlayerIndex, splitActive) : IDLE_CONTROLS;
      if (i === 0 && s.coolDown) c = s.coolDown.computeControls(dt); // после финиша — автопилот
      s.lastControls[i] = c;
      s.cars[i].preStep(c, dt);
    }
    for (const a of s.ai) a.car.preStep(frozen ? IDLE_CONTROLS : a.driver.computeControls(dt), dt);
    this.physics.step();
    for (const a of s.ai) {
      a.car.postStep(dt);
      applyWallAssist(a.car, this.track, dt);
      if (a.racerName) {
        // гонщика ставим на колёса там же, где он застрял; разбитый — сход
        if (a.driver.needsRespawn && !a.car.damage.wrecked) a.driver.placeAt(this.track.progressAt(a.car.currPos));
      } else if (a.driver.needsRespawn || a.car.damage.wrecked) {
        this.respawnTraffic(a, s.cars);
      }
    }
    for (let i = 0; i < s.cars.length; i++) {
      const car = s.cars[i];
      car.postStep(dt);
      applyWallAssist(car, this.track, dt);
      if (car.damage.lastImpactStrength > 0) {
        this.input.rumble(i as PlayerIndex, car.damage.lastImpactStrength, 180);
        logger.event('impact', {
          player: i, with: this.impactPartner(car, s), dv: round1(car.damage.lastImpactDv), damage: round1(car.damage.lastImpactDamage),
          health: round1(car.damage.health), speedKmh: Math.round(Math.abs(car.speedMs) * 3.6),
          x: round1(car.currPos.x), z: round1(car.currPos.z), progress: round3(this.track.progressAt(car.currPos)),
          wrecked: car.damage.wrecked,
        });
      }
    }
    this.telemetryTimer += dt;
    if (this.telemetryTimer >= 0.5) {
      this.telemetryTimer = 0;
      this.aiTelemetryToggle = !this.aiTelemetryToggle;
      if (this.aiTelemetryToggle && s.race) {
        // соперники — раз в секунду (для разбора стычек и темпа)
        s.ai.forEach((a, k) => {
          if (!a.racerName) return;
          const r = s.race!.racers[s.cars.length + s.ai.slice(0, k).filter((x) => x.racerName).length];
          logger.telemetry('rival', {
            name: a.racerName, v: Math.round(a.car.speedMs * 3.6), hp: Math.round(a.car.damage.health),
            x: round1(a.car.currPos.x), z: round1(a.car.currPos.z), progress: round3(this.track.progressAt(a.car.currPos)),
            lap: r?.lap ?? null, draft: round2(a.car.draft),
          });
        });
      }
      s.cars.forEach((car, i) => {
        const r = s.race?.racers[i];
        logger.telemetry('car', {
          player: i, v: Math.round(car.speedMs * 3.6), rpm: Math.round(car.rpm), gear: car.gear, hp: Math.round(car.damage.health),
          thr: round2(s.lastControls[i]?.throttle ?? 0), brk: round2(s.lastControls[i]?.brake ?? 0),
          st: round2(s.lastControls[i]?.steer ?? 0), hb: s.lastControls[i]?.handbrake ? 1 : 0, fps: this.loop.fps,
          draft: round2(car.draft),
          x: round1(car.currPos.x), y: round1(car.currPos.y), z: round1(car.currPos.z),
          progress: round3(this.track.progressAt(car.currPos)), lap: r?.lap ?? null, wheels: car.wheelsInContact,
        });
      });
    }

    if (s.race && s.endTimer === null) {
      s.race.update(dt, [...s.cars.map((c) => c.currPos), ...s.ai.filter((a) => a.racerName).map((a) => a.car.currPos)]);
      const r = s.race.racers[0];
      if (r.finished) {
        const field = this.buildField(s);
        s.result = { completed: true, time: r.finishTime, lapTimes: [...r.lapTimes], healths: s.cars.map((c) => c.damage.health), field };
        s.endTimer = 3;
        // После финиша — «призрак» на автопилоте: соперники проходят сквозь, урона нет.
        s.cars[0].setGhost(true);
        s.models[0].setGhost(true);
        s.coolDown = new AIDriver(s.cars[0], this.track, { laneOffset: 0, cruiseKmh: 90, direction: 1, maxLateralAccel: 8 });
        const place = field.length > 1 ? [...field].sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity)).findIndex((f) => f.driver === 'player') + 1 : 0;
        this.raceHud.message(`ФИНИШ ${r.finishTime!.toFixed(2)} с${place ? ` — ${place}-е место` : ''}`);
      } else if (s.cars[0].damage.wrecked) {
        s.result = { completed: false, time: null, lapTimes: [...r.lapTimes], healths: s.cars.map((c) => c.damage.health), field: this.buildField(s) };
        s.endTimer = 3;
        this.raceHud.message('МАШИНА РАЗБИТА — заезд проигран');
      }
    }
    if (s.endTimer !== null) {
      s.endTimer -= dt;
      if (s.endTimer <= 0) this.endSession();
    }
  }

  private render(dt: number, alpha: number): void {
    if (dt >= 0.2) logger.event('perf.hitch', { frameMs: Math.round(dt * 1000), fps: this.loop.fps, inSession: this.session !== null });
    this.input.pollGamepads();
    const actions = this.input.consumeActions();
    if (actions.toggleMute) this.audio.toggleMute();
    const s = this.session;

    if (!s) {
      this.renderIdle(dt);
      return;
    }

    if (actions.toggleSplit) this.toggleSplit();
    if (actions.toggleOrientation) this.split.toggleOrientation();
    if (s.cfg.kind === 'free') {
      if (actions.repair) {
        for (const car of s.cars) car.damage.repair();
        console.info('[Game] отладочный ремонт');
      }
      if (actions.back) {
        this.endSession();
        return;
      }
    }
    actions.reset.forEach((r, i) => {
      if (r && s.cars[i] && s.endTimer === null) {
        s.cars[i].resetUpright();
        console.info(`[Game] P${i + 1}: машина поставлена на колёса`);
        logger.event('car.reset', { player: i, x: round1(s.cars[i].currPos.x), z: round1(s.cars[i].currPos.z) });
      }
    });

    for (let i = 0; i < s.cars.length; i++) {
      const car = s.cars[i];
      s.models[i].sync(alpha);
      car.getInterpolated(alpha, this.tmpPos, this.tmpRot);
      this.chaseCams[i].update(this.tmpPos, this.tmpRot, car.speedMs, dt);
      s.engines[i].position.copy(this.tmpPos);
      s.engines[i].setRpm(car.rpm, car.throttleOut, car.engineRunning);
    }

    for (const a of s.ai) {
      a.model.sync(alpha);
      a.engine.position.copy(a.car.currPos);
      a.engine.setRpm(a.car.rpm, a.car.throttleOut * 0.4, a.car.engineRunning);
    }

    this.audio.update(this.split.activeCameras);
    this.split.render(this.sceneRenderer.scene);
    this.hud.update(s.cars, this.split, this.input.padStatus, this.loop.fps, this.audio.state);
    if (s.race && s.endTimer === null) {
      this.raceHud.update(s.race, ['Ты', ...s.cars.slice(1).map(() => 'P2'), ...s.ai.filter((a) => a.racerName).map((a) => a.racerName!)]);
    }
  }

  /** Фон меню: медленный облёт полигона. */
  private renderIdle(dt: number): void {
    this.idleAngle += dt * 0.08;
    const cam = this.chaseCams[0].camera;
    const c = this.track.center;
    const r = this.track.radius;
    cam.position.set(c.x + Math.cos(this.idleAngle) * r, c.y + 90, c.z + Math.sin(this.idleAngle) * r * 0.8);
    cam.lookAt(c.x, c.y, c.z);
    this.audio.update([]);
    this.split.render(this.sceneRenderer.scene);
  }
}
