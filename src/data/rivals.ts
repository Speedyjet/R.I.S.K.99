/**
 * Соперники режима «Ключ на капот». Имена и прозвища вымышленные.
 * Соперник едет по трассе сам (AIDriver) на своей машине. Уровень растёт от злости
 * и от каждой победы игрока над ним (см. CareerManager.duelRivalSkill).
 */
export interface RivalSpec {
  id: string;
  name: string;
  nickname: string;
  /** Машина соперника в начале карьеры (id из VEHICLES). */
  startingCarId: string;
  /** Прочность машины соперника, которую ты получишь при победе (%). */
  startingCarHealth: number;
  /** Базовый уровень 0..1 при нейтральном отношении (доля предела сцепления машины). */
  skill: number;
  /** Имя knot-а в ink-истории для диалога перед дуэлью. */
  inkKnot: string;
}

export const RIVALS: RivalSpec[] = [
  {
    id: 'dana-korvin',
    name: 'Дана Корвин',
    nickname: 'Сварка',
    startingCarId: 'tsurugi-hayate-gt4',
    startingCarHealth: 88,
    skill: 0.7, // ≈ 50.6 с на любой из машин; игрок ≈ 49.3 с на Vigil — злить её рискованно
    inkKnot: 'dana',
  },
];
