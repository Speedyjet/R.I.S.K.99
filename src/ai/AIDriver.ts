import * as THREE from 'three';
import type { Car, CarControls } from '../physics/Car';

/** Маршрут для ИИ (реализует TestTrack). */
export interface AIPath {
  readonly length: number;
  progressAt(pos: THREE.Vector3): number;
  sampleAt(progress: number, offset?: number, out?: { position: THREE.Vector3; tangent: THREE.Vector3 }): { position: THREE.Vector3; tangent: THREE.Vector3 };
}

export interface AIDriverOptions {
  /** Смещение полосы вправо от осевой (м); встречка — отрицательное при direction = −1 не нужно, см. ниже. */
  laneOffset: number;
  /** Крейсерская скорость (км/ч). */
  cruiseKmh: number;
  /** 1 — по ходу трассы, −1 — навстречу. */
  direction: 1 | -1;
  /** Допустимое боковое ускорение в поворотах (м/с²): трафик ~3, гонщик ~8. */
  maxLateralAccel: number;
}

/**
 * Водитель на том же DynamicRayCastVehicleController, что и игрок: выдаёт CarControls.
 * Руль — pure pursuit на точку упреждения на своей полосе; скорость — из кривизны впереди;
 * застрял — сдаёт назад; перевернулся — сообщает needsRespawn.
 */
export class AIDriver {
  private stuckTimer = 0;
  private reverseTimer = 0;
  private flippedTimer = 0;
  /** true — машина перевернулась или безнадёжно застряла; владелец переставляет её. */
  needsRespawn = false;

  private readonly sA = { position: new THREE.Vector3(), tangent: new THREE.Vector3() };
  private readonly sB = { position: new THREE.Vector3(), tangent: new THREE.Vector3() };
  private readonly local = new THREE.Vector3();
  private readonly invRot = new THREE.Quaternion();
  private readonly up = new THREE.Vector3();

  constructor(
    readonly car: Car,
    private readonly path: AIPath,
    readonly opts: AIDriverOptions,
  ) {}

  /** Полоса в системе координат трассы: для встречки знак смещения меняется (правая полоса по её ходу). */
  private get offset(): number {
    return this.opts.laneOffset * this.opts.direction;
  }

  computeControls(dt: number): CarControls {
    const car = this.car;
    const pos = car.currPos;
    const speed = car.speedMs; // > 0 — вперёд
    const dir = this.opts.direction;
    const p = this.path.progressAt(pos);

    // --- перевернулся? ---
    this.up.set(0, 1, 0).applyQuaternion(car.currRot);
    this.flippedTimer = this.up.y < 0.3 ? this.flippedTimer + dt : 0;
    if (this.flippedTimer > 2) this.needsRespawn = true;

    // --- руль: точка упреждения на полосе ---
    const lookahead = 7 + Math.abs(speed) * 0.55;
    const target = this.path.sampleAt(p + (dir * lookahead) / this.path.length, this.offset, this.sA).position;
    this.invRot.copy(car.currRot).invert();
    this.local.subVectors(target, pos).applyQuaternion(this.invRot); // +X вперёд, +Z вправо
    const angle = Math.atan2(this.local.z, this.local.x);
    let steer = THREE.MathUtils.clamp(angle / car.spec.maxSteerAngle, -1, 1);

    // --- целевая скорость из кривизны: угол между касательными через 15 м и 60 м ---
    const tNear = this.path.sampleAt(p + (dir * 15) / this.path.length, 0, this.sA).tangent;
    const tFar = this.path.sampleAt(p + (dir * 60) / this.path.length, 0, this.sB).tangent;
    const turn = Math.acos(THREE.MathUtils.clamp(tNear.dot(tFar), -1, 1)); // рад на 45 м
    const cruise = this.opts.cruiseKmh / 3.6;
    let vTarget = cruise;
    if (turn > 0.02) {
      const radius = 45 / turn;
      vTarget = Math.min(cruise, Math.sqrt(this.opts.maxLateralAccel * radius));
    }

    // --- газ / тормоз (не допускаем тормоза на месте: в Car это включает задний ход) ---
    const err = vTarget - speed;
    let throttle = THREE.MathUtils.clamp(err * 0.25, 0, 1);
    let brake = err < -1.5 && speed > 2 ? THREE.MathUtils.clamp(-err * 0.12, 0, 1) : 0;

    // --- застрял: газ есть, скорости нет → сдаём назад с обратным рулём ---
    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;
      return { throttle: 0, brake: 1, steer: -steer, handbrake: false };
    }
    if (throttle > 0.3 && Math.abs(speed) < 0.8) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 2.5) {
        this.stuckTimer = 0;
        this.reverseTimer = 1.5;
      }
    } else {
      this.stuckTimer = 0;
    }
    if (speed < -0.5 && this.reverseTimer <= 0) {
      // после разворота назад — сначала остановиться
      throttle = 0.6;
      brake = 0;
      steer = 0;
    }
    return { throttle, brake, steer, handbrake: false };
  }

  /** Поставить машину на полосу на заданном прогрессе. */
  placeAt(progress: number): void {
    const s = this.path.sampleAt(progress, this.offset, this.sA);
    const t = s.tangent.clone().multiplyScalar(this.opts.direction);
    const yaw = Math.atan2(-t.z, t.x);
    this.car.teleport(s.position.clone().setY(1.2), yaw);
    this.needsRespawn = false;
    this.flippedTimer = 0;
    this.stuckTimer = 0;
    this.reverseTimer = 0;
  }
}
