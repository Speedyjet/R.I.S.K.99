import type * as THREE from 'three';

export interface SpawnPoint {
  position: THREE.Vector3;
  yaw: number;
}

export interface TrackSample {
  position: THREE.Vector3;
  /** Горизонтальное направление движения (y = 0, нормирован). */
  tangent: THREE.Vector3;
}

/**
 * Общий интерфейс трассы: его используют Game, AIDriver, RaceSession.
 * Прогресс 0..1 считается от стартовой линии вдоль осевой.
 */
export interface RaceTrack {
  readonly id: string;
  readonly name: string;
  readonly group: THREE.Group;
  /** Стартовая решётка: ряды по 2 позади стартовой линии. */
  readonly spawns: SpawnPoint[];
  /** Длина круга по осевой (м). */
  readonly length: number;
  readonly roadHalfWidth: number;
  /** Расстояние от осевой до внутренней грани бортов (м) — для «скольжения по борту». */
  readonly wallDistance?: number;
  /** Центр и радиус области трассы — для камеры облёта в меню. */
  readonly center: THREE.Vector3;
  readonly radius: number;
  /** Смещение «гоночной линии» соперников от осевой (м): полигон — внутренняя траектория, иначе 0. */
  readonly racingLineOffset?: number;
  /** Цвет неба/тумана. */
  readonly skyColor?: number;
  progressAt(pos: THREE.Vector3): number;
  sampleAt(progress: number, offset?: number, out?: TrackSample): TrackSample;
}
