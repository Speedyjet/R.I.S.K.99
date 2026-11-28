import type { VehicleClass } from './VehicleSpec';

/**
 * Турниры карьеры (по мотивам оригинала: взнос, этапы, призы за 1–3 место
 * на каждом этапе и по итогам). Соперники едут по трассе сами (AIDriver).
 */
export interface OpponentSpec {
  name: string;
  /** Машина соперника (id из VEHICLES). */
  carId: string;
  /** Уровень 0..1: доля предела сцепления машины, до которой гонит ИИ. */
  skill: number;
}

export interface TournamentSpec {
  id: string;
  name: string;
  carClass: VehicleClass;
  entryFee: number;
  /** Круги на каждом этапе. */
  stages: number[];
  /** Призы за 1, 2, 3 место на этапе. */
  stagePrizes: [number, number, number];
  /** Призы за 1, 2, 3 место по очкам турнира. */
  overallPrizes: [number, number, number];
  field: OpponentSpec[];
}

/** Очки за места 1..4 (как в кубках — чем выше, тем больше). */
export const POINTS_BY_PLACE = [10, 6, 4, 3];

/**
 * Калибровка уровней (симуляция, 2 круга со старта с места; игрок ≈ 54.5 с на Hayate):
 * Ринат Vigil 0.625 ≈ 51.3 с, Марта Hayate 0.4 ≈ 54.2 с, Ким Hayate 0.23 ≈ 57.5 с.
 */
export const TOURNAMENTS: TournamentSpec[] = [
  {
    id: 'polygon-cup-a',
    name: 'Кубок полигона · класс A',
    carClass: 'A',
    entryFee: 1500,
    stages: [2, 3, 2],
    stagePrizes: [4000, 2000, 1000],
    overallPrizes: [5000, 2500, 1000],
    field: [
      { name: 'Ринат «Фура» Галеев', carId: 'halvorsen-vigil-rs', skill: 0.625 },
      { name: 'Марта Лисс', carId: 'tsurugi-hayate-gt4', skill: 0.4 },
      { name: 'Ким «Тихий» Оу', carId: 'tsurugi-hayate-gt4', skill: 0.23 },
    ],
  },
];
