import type { VehicleSpec } from './VehicleSpec';

/**
 * Две вымышленные модели конца 90-х с разными характерами:
 *  — Vigil RS: «ракета» — мощный мотор и максималка, но меньше сцепления и прижима, руль ленивее;
 *  — Hayate GT-4: «цепкая» — слабее на прямой, но полный привод, сцепление, прижим и острый руль.
 * Названия и бренды придуманы, дизайн композитный (клиновидный нос + широкая корма + антикрыло).
 */
export const VEHICLES: VehicleSpec[] = [
  {
    id: 'halvorsen-vigil-rs',
    brand: 'Halvorsen',
    model: 'Vigil RS',
    year: 1998,
    class: 'A',
    drivetrain: 'RWD',
    price: 64000,
    repairCostFull: 9000,

    mass: 1250,
    chassisHalfExtents: [2.1, 0.32, 0.92],
    centerOfMassDrop: 0.35,
    weightFrontRatio: 0.48, // мотор за передней осью + КПП сзади — почти нейтральный баланс
    inertiaScale: 1.6,

    wheelRadius: 0.34,
    wheelWidth: 0.28,
    wheelBaseFront: 1.35,
    wheelBaseRear: 1.3,
    trackHalfWidth: 0.82,
    wheelMountHeight: -0.05,
    suspensionRestLength: 0.32,
    suspensionStiffness: 32,
    suspensionCompression: 2.4,
    suspensionRelaxation: 3.6,
    maxSuspensionTravel: 0.25,
    maxSuspensionForce: 60000,
    frictionSlipFront: 2.4,
    frictionSlipRear: 2.25,
    sideFrictionStiffnessRear: 1.0,
    handbrakeSideFrictionStiffnessRear: 0.3,
    handbrakeFrictionSlipRear: 0.9,

    maxTorque: 440,
    idleRpm: 900,
    redlineRpm: 7600,
    gearRatios: [3.1, 2.1, 1.55, 1.2, 0.98, 0.82],
    reverseRatio: 3.0,
    finalDrive: 3.6,
    torqueCurveLow: 0.55,
    peakTorqueRpm: 5200,

    maxSteerAngle: 0.5,
    highSpeedSteerFactor: 0.32,
    maxBrakeForce: 40,
    handbrakeForce: 60,

    topSpeedKmh: 270,
    aiMaxLateral: 28, // выше — заднеприводную Vigil разворачивает
    measured: { accel0to100: 3.71, brake100to0: 23.2 },
    downforceCoefficient: 1.0,

    bodyColor: 0xc8341e,
    accentColor: 0x1b1b1f,
  },
  {
    id: 'tsurugi-hayate-gt4',
    brand: 'Tsurugi',
    model: 'Hayate GT-4',
    year: 1997,
    class: 'A',
    drivetrain: 'AWD',
    awdRearBias: 0.6,
    price: 61000,
    repairCostFull: 8200,

    mass: 1320,
    chassisHalfExtents: [2.05, 0.33, 0.9],
    centerOfMassDrop: 0.33,
    weightFrontRatio: 0.56, // тяжёлый турбо-мотор спереди — нос плужит на входе
    inertiaScale: 1.6,

    wheelRadius: 0.33,
    wheelWidth: 0.26,
    wheelBaseFront: 1.3,
    wheelBaseRear: 1.28,
    trackHalfWidth: 0.8,
    wheelMountHeight: -0.05,
    suspensionRestLength: 0.32,
    suspensionStiffness: 34,
    suspensionCompression: 2.5,
    suspensionRelaxation: 3.8,
    maxSuspensionTravel: 0.25,
    maxSuspensionForce: 60000,
    frictionSlipFront: 2.5,
    frictionSlipRear: 2.4,
    sideFrictionStiffnessRear: 1.0,
    handbrakeSideFrictionStiffnessRear: 0.35,
    handbrakeFrictionSlipRear: 1.0,

    maxTorque: 315,
    idleRpm: 950,
    redlineRpm: 7800,
    gearRatios: [3.3, 2.2, 1.6, 1.25, 1.0, 0.84],
    reverseRatio: 3.1,
    finalDrive: 3.7,
    torqueCurveLow: 0.6,
    peakTorqueRpm: 5600,

    maxSteerAngle: 0.58,
    highSpeedSteerFactor: 0.5,
    maxBrakeForce: 42,
    handbrakeForce: 55,

    topSpeedKmh: 232,
    aiMaxLateral: 32,
    measured: { accel0to100: 4.88, brake100to0: 23.5 },
    downforceCoefficient: 1.5,

    bodyColor: 0x2a6fd6,
    accentColor: 0xe8e8ea,
  },
];
