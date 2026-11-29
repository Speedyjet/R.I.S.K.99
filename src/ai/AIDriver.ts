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
  /** Допустимое боковое ускорение в поворотах (м/с²): трафик ~3, гонщик ~12–14. */
  maxLateralAccel: number;
  /** Замедление, на которое ИИ рассчитывает при торможении перед поворотом (м/с²). По умолчанию 6. */
  brakeDecel?: number;
}

/**
 * Водитель на том же DynamicRayCastVehicleController, что и игрок: выдаёт CarControls.
 * Руль — pure pursuit на точку упреждения на своей полосе; скорость — из кривизны впереди;
 * застрял — сдаёт назад; перевернулся — сообщает needsRespawn.
 */
export class AIDriver {
  private stuckTimer = 0;
  /** Объезд: сторона (−1 влево, +1 вправо) и сколько ещё секунд держать смещение. */
  private avoidSide = 0;
  private avoidTimer = 0;
  /** Другие машины на трассе — чтобы объезжать, а не таранить. */
  private others: readonly Car[] = [];
  private readonly rel = new THREE.Vector3();
  private reverseTimer = 0;
  /** Подряд неудачных попыток выбраться — после 3 ставим машину обратно на трассу. */
  private stuckAttempts = 0;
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

  setOthers(cars: readonly Car[]): void {
    this.others = cars.filter((c) => c !== this.car);
  }

  /** Полоса в системе координат трассы: для встречки знак смещения меняется (правая полоса по её ходу). */
  private get offset(): number {
    const base = this.opts.laneOffset + this.avoidSide * 4.5;
    return THREE.MathUtils.clamp(base, -6.5, 6.5) * this.opts.direction;
  }

  /**
   * Машина впереди на своей линии (до 16 м, ±2.4 м вбок)? Тогда уходим в сторону на 1.5 с,
   * а если места совсем нет (ближе 7 м) — возвращаем её скорость как предел.
   */
  private checkAhead(dt: number): number {
    this.avoidTimer = Math.max(0, this.avoidTimer - dt);
    if (this.avoidTimer === 0) this.avoidSide = 0;
    let speedCap = Infinity;
    for (const o of this.others) {
      this.rel.subVectors(o.currPos, this.car.currPos).applyQuaternion(this.invRot);
      if (this.rel.x <= 0 || this.rel.x > 16 || Math.abs(this.rel.z) > 2.4) continue;
      const closing = this.car.speedMs - o.speedMs;
      if (closing < 0.5) continue;
      if (this.avoidTimer === 0) {
        // объезжаем с той стороны, где свободнее: от его смещения относительно нас
        this.avoidSide = this.rel.z >= 0 ? -1 : 1;
      }
      this.avoidTimer = 1.5;
      if (this.rel.x < 7) speedCap = Math.min(speedCap, Math.max(0, o.speedMs));
    }
    return speedCap;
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

    this.invRot.copy(car.currRot).invert();
    const aheadCap = this.others.length ? this.checkAhead(dt) : Infinity;

    // --- руль: точка упреждения на полосе ---
    const lookahead = 6 + Math.abs(speed) * 0.35;
    const target = this.path.sampleAt(p + (dir * lookahead) / this.path.length, this.offset, this.sA).position;
    this.local.subVectors(target, pos).applyQuaternion(this.invRot); // +X вперёд, +Z вправо
    const angle = Math.atan2(this.local.z, this.local.x);
    let steer = THREE.MathUtils.clamp(angle / car.spec.maxSteerAngle, -1, 1);

    // --- целевая скорость: профиль торможения по кривизне на 0..150 м вперёд ---
    // В каждой точке: скорость прохождения поворота √(aLat·R), отодвинутая назад
    // на тормозной путь: v² = v_поворота² + 2·a_торм·d. Берём минимум по всем точкам.
    const cruise = this.opts.cruiseKmh / 3.6;
    const decel = this.opts.brakeDecel ?? 6;
    let vTarget = cruise;
    for (let d = 0; d <= 150; d += 15) {
      const t1 = this.path.sampleAt(p + (dir * d) / this.path.length, 0, this.sA).tangent;
      const t2 = this.path.sampleAt(p + (dir * (d + 25)) / this.path.length, 0, this.sB).tangent;
      const turn = Math.acos(THREE.MathUtils.clamp(t1.dot(t2), -1, 1)); // рад на 25 м
      if (turn < 0.01) continue;
      const vCorner = Math.sqrt(this.opts.maxLateralAccel * (25 / turn));
      const allowed = Math.sqrt(vCorner * vCorner + 2 * decel * Math.max(0, d - 5));
      if (allowed < vTarget) vTarget = allowed;
    }

    vTarget = Math.min(vTarget, aheadCap);

    // --- газ / тормоз (не допускаем тормоза на месте: в Car это включает задний ход) ---
    const err = vTarget - speed;
    let throttle = THREE.MathUtils.clamp(err * 0.4, 0, 1);
    let brake = err < -1 && speed > 2 ? THREE.MathUtils.clamp(-err * 0.25, 0, 1) : 0;

    // --- застрял: газ есть, скорости нет → сдаём назад с обратным рулём ---
    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;
      return { throttle: 0, brake: 1, steer: -steer, handbrake: false };
    }
    // «Ползёт» вдоль стены на 2–3 км/ч — тоже застрял (раньше порог 0.8 м/с это пропускал).
    if (throttle > 0.3 && Math.abs(speed) < 2) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 2.5) {
        this.stuckTimer = 0;
        this.reverseTimer = 2; // 0.4 с из них съедает задержка включения заднего хода
        if (++this.stuckAttempts >= 3) this.needsRespawn = true;
      }
    } else {
      this.stuckTimer = 0;
      if (speed > 8) this.stuckAttempts = 0;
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
    this.car.teleport(s.position.clone().setY(s.position.y + 1.2), yaw); // над дорогой с учётом рельефа
    this.needsRespawn = false;
    this.flippedTimer = 0;
    this.stuckTimer = 0;
    this.reverseTimer = 0;
    this.stuckAttempts = 0;
  }
}
