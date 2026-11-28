import type { VehicleSpec } from './VehicleSpec';
import { VEHICLES } from './vehicles';

/**
 * Гражданский трафик: вымышленные седан и фургон конца 90-х.
 * Физика та же (VehicleSpec), но мягче и медленнее; в салоне не продаются.
 */
const base = VEHICLES[0];

export const TRAFFIC_VEHICLES: VehicleSpec[] = [
  {
    ...base,
    id: 'traffic-okra-familia',
    brand: 'Okra',
    model: 'Familia 1.6',
    class: 'C',
    drivetrain: 'FWD',
    price: 0,
    repairCostFull: 0,
    mass: 1150,
    chassisHalfExtents: [2.15, 0.42, 0.86],
    centerOfMassDrop: 0.3,
    weightFrontRatio: 0.6,
    wheelRadius: 0.31,
    wheelBaseFront: 1.3,
    wheelBaseRear: 1.25,
    trackHalfWidth: 0.76,
    suspensionStiffness: 24,
    maxTorque: 140,
    redlineRpm: 6200,
    gearRatios: [3.5, 2.1, 1.4, 1.05, 0.85],
    topSpeedKmh: 175,
    downforceCoefficient: 0.2,
    spoiler: false,
    bodyColor: 0x8a9a7b,
    accentColor: 0x3a3a3a,
  },
  {
    ...base,
    id: 'traffic-brannock-hauler',
    brand: 'Brannock',
    model: 'Hauler',
    class: 'C',
    drivetrain: 'RWD',
    price: 0,
    repairCostFull: 0,
    mass: 1900,
    chassisHalfExtents: [2.4, 0.75, 0.95],
    centerOfMassDrop: 0.25,
    weightFrontRatio: 0.52,
    inertiaScale: 2.0,
    wheelRadius: 0.36,
    wheelBaseFront: 1.55,
    wheelBaseRear: 1.45,
    trackHalfWidth: 0.85,
    wheelMountHeight: -0.4,
    suspensionStiffness: 30,
    maxTorque: 230,
    redlineRpm: 5200,
    gearRatios: [3.9, 2.3, 1.5, 1.1, 0.9],
    topSpeedKmh: 150,
    downforceCoefficient: 0.1,
    spoiler: false,
    bodyColor: 0xd8d4c8,
    accentColor: 0x2b4a7a,
  },
];
