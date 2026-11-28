import type { VehicleClass } from './VehicleSpec';

/**
 * Турниры карьеры (по мотивам оригинала: взнос, этапы, призы за 1–3 место
 * на каждом этапе и по итогам). Пока у соперников нет ИИ (Этап 3), их результат —
 * эталонное время круга с небольшим разбросом по этапам.
 */
export interface GhostDriver {
  name: string;
  /** Эталон круга на полигоне (с). */
  lapTime: number;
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
  field: GhostDriver[];
}

/** Очки за места 1..4 (как в кубках — чем выше, тем больше). */
export const POINTS_BY_PLACE = [10, 6, 4, 3];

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
      { name: 'Ринат «Фура» Галеев', lapTime: 24.6 },
      { name: 'Марта Лисс', lapTime: 25.8 },
      { name: 'Ким «Тихий» Оу', lapTime: 27.5 },
    ],
  },
];
