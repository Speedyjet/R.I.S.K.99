/**
 * Соперники режима «Ключ на капот». Имена и прозвища вымышленные.
 * Пока у соперников нет ИИ (появится на Этапе 3), дуэль идёт против эталонного времени:
 * targetLapTime × laps, с поправкой на настроение соперника (см. CareerManager.duelTargetTime).
 */
export interface RivalSpec {
  id: string;
  name: string;
  nickname: string;
  /** Машина соперника в начале карьеры (id из VEHICLES). */
  startingCarId: string;
  /** Прочность машины соперника, которую ты получишь при победе (%). */
  startingCarHealth: number;
  /** Эталонное время круга на полигоне (с) при нейтральном настроении. */
  targetLapTime: number;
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
    targetLapTime: 25, // калибровка: игрок прошёл 2 круга за 50.02 с
    inkKnot: 'dana',
  },
];
