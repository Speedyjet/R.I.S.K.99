/**
 * Схема характеристик вымышленного автомобиля.
 * Все бренды и модели — вымышленные (см. CLAUDE.md, раздел IP Safety).
 * Единицы: метры, килограммы, ньютоны, ньютон-метры, радианы.
 * Локальные оси шасси: +X — вперёд, +Y — вверх, +Z — вправо
 * (это дефолтные оси DynamicRayCastVehicleController: forward = 0, up = 1).
 */
export type Drivetrain = 'FWD' | 'RWD' | 'AWD';
export type VehicleClass = 'C' | 'B' | 'A' | 'Super';

export interface VehicleSpec {
  id: string;
  brand: string;
  model: string;
  year: number;
  class: VehicleClass;
  drivetrain: Drivetrain;
  /** Для AWD: доля момента на заднюю ось (0..1). */
  awdRearBias?: number;

  // Экономика (будет использоваться в Этапе 2)
  price: number;
  /** Стоимость полного ремонта со 100% повреждений. */
  repairCostFull: number;

  // Кузов
  mass: number;
  /** Полуразмеры коробки шасси [длина/2, высота/2, ширина/2]. */
  chassisHalfExtents: [number, number, number];
  /** Смещение центра масс вниз относительно центра коллайдера (м, положительное = ниже). */
  centerOfMassDrop: number;
  /**
   * Доля массы на передней оси (0.35..0.60). Из неё считается продольное положение ЦМ:
   * x = −wheelBaseRear + (wheelBaseFront + wheelBaseRear) · weightFrontRatio.
   * Меньше 0.5 — тяжёлая корма (зацеп на выходе, занос при сбросе газа),
   * больше 0.5 — тяжёлый нос (снос передней оси на входе).
   */
  weightFrontRatio: number;
  /** Множитель тензора инерции — больше = машина ленивее кренится/вращается. */
  inertiaScale: number;

  // Колёса и подвеска (передаются в addWheel / setWheel*)
  wheelRadius: number;
  wheelWidth: number;
  /** Расстояние от центра шасси до передней/задней оси по X. */
  wheelBaseFront: number;
  wheelBaseRear: number;
  /** Половина колеи по Z. */
  trackHalfWidth: number;
  /** Высота точки крепления колеса относительно центра шасси по Y. */
  wheelMountHeight: number;
  suspensionRestLength: number;
  suspensionStiffness: number;
  suspensionCompression: number;
  suspensionRelaxation: number;
  maxSuspensionTravel: number;
  maxSuspensionForce: number;
  frictionSlipFront: number;
  frictionSlipRear: number;
  /** Боковая жёсткость трения задней оси в обычном режиме и под ручником. */
  sideFrictionStiffnessRear: number;
  handbrakeSideFrictionStiffnessRear: number;
  handbrakeFrictionSlipRear: number;

  // Двигатель и трансмиссия
  maxTorque: number;
  idleRpm: number;
  redlineRpm: number;
  /** Передаточные числа передач (без задней). */
  gearRatios: number[];
  reverseRatio: number;
  finalDrive: number;
  /** Доля момента на холостых → на пике (простая кривая). */
  torqueCurveLow: number;
  peakTorqueRpm: number;

  // Управление
  maxSteerAngle: number;
  /** Во сколько раз уменьшается угол руля на высокой скорости (0..1). */
  highSpeedSteerFactor: number;
  maxBrakeForce: number;
  handbrakeForce: number;

  // Аэродинамика (аркадные коэффициенты)
  /**
   * Максимальная скорость (км/ч). Коэффициент сопротивления ~v² выводится из неё
   * автоматически: тяга на высшей передаче на этой скорости = сопротивлению.
   */
  topSpeedKmh: number;
  /** Прижимная сила = k · v² (Н), вдоль «низа» кузова, только когда колёса на земле. */
  downforceCoefficient: number;

  /**
   * Предел бокового ускорения, до которого ИИ может гнать эту машину без вылета (м/с²).
   * Замерено в headless-симуляции на полигоне. Уровень соперника 0..1 → 14 + (предел − 14)·уровень.
   */
  aiMaxLateral: number;
  /** Замеры в симуляции (для витрины салона): разгон 0–100 км/ч (с), торможение 100–0 (м). */
  measured?: { accel0to100: number; brake100to0: number };

  // Визуал
  /** Антикрыло (по умолчанию есть; у гражданских машин — нет). */
  spoiler?: boolean;
  bodyColor: number;
  accentColor: number;
}
