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

export interface CareerStats {
  racesStarted: number;
  duelsWon: number;
  duelsLost: number;
  carsWon: number;
  carsLost: number;
  moneySpentOnRepairs: number;
}

export interface CareerState {
  version: typeof CAREER_SAVE_VERSION;
  money: number;
  garageSlots: number;
  garage: OwnedCar[];
  activeCarUid: string | null;
  rivals: Record<string, RivalState>;
  stats: CareerStats;
  /** Нет машин и денег на самую дешёвую — карьера окончена. */
  bankrupt: boolean;
}
