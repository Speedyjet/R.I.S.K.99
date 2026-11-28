/**
 * Единое состояние карьеры (CLAUDE.md: «состояние карьеры хранится в едином CareerState»).
 * Только данные, без логики — логика в CareerManager. Сериализуется в localStorage как есть.
 */
export const CAREER_SAVE_VERSION = 1;

export interface OwnedCar {
  /** Уникальный id экземпляра (две одинаковые модели в гараже различаются по uid). */
  uid: string;
  specId: string;
  /** Прочность корпуса 0..100, переносится между гонками. */
  health: number;
  acquiredBy: 'purchase' | 'duel';
}

export interface RivalState {
  id: string;
  /** Отношение соперника к игроку −100..100 (меняется выборами в диалоге и исходом дуэли). */
  respect: number;
  /** Текущая машина соперника (null — проиграл всё и выбыл). */
  carSpecId: string | null;
  carHealth: number;
  duelsWonByPlayer: number;
  duelsLostByPlayer: number;
}

/** Результат одного участника на этапе турнира. */
export interface StageEntry {
  /** 'player' или имя соперника из TournamentSpec.field. */
  driver: string;
  /** null — не финишировал (машина разбита). */
  time: number | null;
  place: number;
  points: number;
}

/** Текущий турнир (только один одновременно). */
export interface TournamentProgress {
  id: string;
  /** Машина, заявленная на турнир — её нельзя продать или поставить в дуэли до конца. */
  carUid: string;
  /** Индекс следующего этапа. */
  stage: number;
  /** Результаты прошедших этапов. */
  results: StageEntry[][];
  /** Сколько призовых уже получено в этом турнире. */
  prizeMoney: number;
}

export interface CareerStats {
  racesStarted: number;
  duelsWon: number;
  duelsLost: number;
  carsWon: number;
  carsLost: number;
  moneySpentOnRepairs: number;
  tournamentsEntered?: number;
  tournamentsWon?: number;
  prizeMoneyTotal?: number;
}

export interface CareerState {
  version: typeof CAREER_SAVE_VERSION;
  money: number;
  garageSlots: number;
  garage: OwnedCar[];
  activeCarUid: string | null;
  rivals: Record<string, RivalState>;
  stats: CareerStats;
  /** Активный турнир или null (поле добавлено позже — в старых сохранениях отсутствует). */
  tournament?: TournamentProgress | null;
  /** Нет машин и денег на самую дешёвую — карьера окончена. */
  bankrupt: boolean;
}
