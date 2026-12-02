import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { VehicleSpec } from '../data/VehicleSpec';
import { DamageModel } from './DamageModel';

/** Нормализованные команды управления (их выдаёт InputManager). */
export interface CarControls {
  throttle: number; // 0..1
  brake: number; // 0..1 (на месте — задний ход)
  steer: number; // -1 (влево) .. +1 (вправо)
  handbrake: boolean;
  /** true — руль с клавиатуры (только 0/±1): включается плавное нарастание. ИИ и стик — без него. */
  digitalSteer?: boolean;
  /** true — ограничитель угла руля по сцеплению (руль игрока). ИИ рулит точно и обходится без него. */
  steerAssist?: boolean;
}

/**
 * Знак руля для Rapier. Ось «вверх» контроллера = +Y, поэтому положительный угол
 * поворачивает колёса вокруг +Y, т.е. от +X к −Z = ВЛЕВО (правая сторона машины — +Z).
 * Если в браузере руль окажется инвертирован — поменяй на +1.
 */
const STEER_SIGN = -1;

/** Ограничитель угла руля по сцеплению (см. preStep): запас на угол увода шин, рад. */
const STEER_SLIP_MARGIN = 0.05;
/**
 * Группы столкновений Rapier: (членство << 16) | фильтр. Дорога и борта — по умолчанию (все биты).
 * Машины — член бита 1, сталкиваются со всем; «призрак» — член бита 2 и видит только бит 0,
 * которого у машин нет, поэтому машины проходят сквозь него, а дорога и борта — нет.
 */
const GROUPS_CAR = (0x0002 << 16) | 0xffff;
const GROUPS_GHOST = (0x0004 << 16) | 0x0001;

/** Сколько держать тормоз на месте до включения заднего хода (с). */
const REVERSE_DELAY = 0.4;

/** Максимальное снижение сопротивления воздуха в слипстриме (вплотную за машиной). */
const DRAFT_MAX = 0.4;
/** Скорость нарастания / возврата руля (долей полного угла в секунду). */
const STEER_RAMP_IN = 4;
const STEER_RAMP_OUT = 7;

// Индексы колёс
export const WHEEL_FL = 0;
export const WHEEL_FR = 1;
export const WHEEL_RL = 2;
export const WHEEL_RR = 3;

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FWD = new THREE.Vector3(1, 0, 0);

export class Car {
  readonly body: RAPIER.RigidBody;
  private readonly chassisCollider: RAPIER.Collider;
  /** «Призрак» (после финиша): сталкивается только с дорогой и бортами, машины проходят сквозь. */
  ghost = false;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly damage = new DamageModel();

  // Телеметрия для HUD/аудио
  speedMs = 0;
  rpm = 0;
  /** -1 = R, 0 = N (во время переключения), 1..N */
  gear = 1;
  throttleOut = 0;
  wheelsInContact = 0;
  /** false — машина разбита, двигатель заглох. */
  engineRunning = true;
  /** Для визуала: стоп-сигналы (рабочий тормоз или ручник) и фонари заднего хода. */
  brakeLightsOn = false;
  reverseLightsOn = false;
  /**
   * Слипстрим 0..1: насколько машина «сидит» в разрежённом воздухе за машиной впереди.
   * Выставляет Game перед каждым шагом; сопротивление воздуха снижается до −DRAFT_MAX.
   */
  draft = 0;
  /** Угол прокрутки колёс для визуала (рад), считается из продольной скорости. */
  wheelSpin = 0;

  // Состояние для интерполяции рендера
  readonly prevPos = new THREE.Vector3();
  readonly currPos = new THREE.Vector3();
  readonly prevRot = new THREE.Quaternion();
  readonly currRot = new THREE.Quaternion();

  /** Выводится из spec.topSpeedKmh в конструкторе. */
  private readonly dragCoefficient: number;
  /** Текущее положение руля −1..1 (доля допустимого угла). */
  private steerCurrent = 0;
  private shiftTimer = 0;
  private reverse = false;
  private reverseHold = 0;
  private readonly prevVel = new THREE.Vector3();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();

  constructor(
    world: RAPIER.World,
    readonly spec: VehicleSpec,
    spawn: THREE.Vector3,
    spawnYaw = 0,
  ) {
    const [hx, hy, hz] = spec.chassisHalfExtents;
    const q = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, spawnYaw);

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, spawn.y, spawn.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setCanSleep(false)
      .setCcdEnabled(true)
      .setLinearDamping(0.02)
      .setAngularDamping(0.6);
    this.body = world.createRigidBody(bodyDesc);

    // Инерция коробки × inertiaScale: тяжелее раскачать по крену — меньше переворотов.
    const m = spec.mass;
    const lx = hx * 2, ly = hy * 2, lz = hz * 2;
    const s = spec.inertiaScale;
    const inertia = {
      x: (m / 12) * (ly * ly + lz * lz) * s * 1.5, // крен — дополнительно усилен
      y: (m / 12) * (lx * lx + lz * lz) * s,
      z: (m / 12) * (lx * lx + ly * ly) * s,
    };
    // ЦМ: вниз — для устойчивости, по X (вперёд) — по развесовке между осями.
    const wheelbase = spec.wheelBaseFront + spec.wheelBaseRear;
    const comX = -spec.wheelBaseRear + wheelbase * spec.weightFrontRatio;
    const colDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setMassProperties(m, { x: comX, y: -spec.centerOfMassDrop, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 })
      .setFriction(0.05) // кузова скользят друг по другу, а не сцепляются и не раскручиваются
      .setRestitution(0.1);
    this.chassisCollider = world.createCollider(colDesc.setCollisionGroups(GROUPS_CAR), this.body);

    this.controller = world.createVehicleController(this.body);
    const dir = { x: 0, y: -1, z: 0 };
    // Ось колеса +Z: Rapier выводит направление «вперёд» колеса из оси, и при +Z оно = +X
    // (совпадает с носом модели). При −Z положительная тяга толкала машину назад.
    const axle = { x: 0, y: 0, z: 1 };
    const mounts: [number, number][] = [
      [spec.wheelBaseFront, -spec.trackHalfWidth], // FL (левая сторона = −Z)
      [spec.wheelBaseFront, spec.trackHalfWidth], // FR
      [-spec.wheelBaseRear, -spec.trackHalfWidth], // RL
      [-spec.wheelBaseRear, spec.trackHalfWidth], // RR
    ];
    mounts.forEach(([x, z], i) => {
      this.controller.addWheel(
        { x, y: spec.wheelMountHeight, z },
        dir,
        axle,
        spec.suspensionRestLength,
        spec.wheelRadius,
      );
      this.controller.setWheelSuspensionStiffness(i, spec.suspensionStiffness);
      this.controller.setWheelSuspensionCompression(i, spec.suspensionCompression);
      this.controller.setWheelSuspensionRelaxation(i, spec.suspensionRelaxation);
      this.controller.setWheelMaxSuspensionTravel(i, spec.maxSuspensionTravel);
      this.controller.setWheelMaxSuspensionForce(i, spec.maxSuspensionForce);
      this.controller.setWheelFrictionSlip(i, i < 2 ? spec.frictionSlipFront : spec.frictionSlipRear);
      this.controller.setWheelSideFrictionStiffness(i, i < 2 ? 1.0 : spec.sideFrictionStiffnessRear);
    });

    // Сопротивление ~v²: на topSpeedKmh тяга высшей передачи ровно уравновешена.
    const vTop = spec.topSpeedKmh / 3.6;
    const topRatio = spec.gearRatios[spec.gearRatios.length - 1] * spec.finalDrive;
    const rpmAtTop = Math.min((vTop / (2 * Math.PI * spec.wheelRadius)) * 60 * topRatio, spec.redlineRpm * 0.99);
    const forceAtTop = (spec.maxTorque * this.torqueFactorAt(rpmAtTop) * topRatio) / spec.wheelRadius;
    this.dragCoefficient = forceAtTop / (vTop * vTop);
    console.info(
      `[Car] ${spec.brand} ${spec.model}: ЦМ x=${comX.toFixed(2)} м (перед ${Math.round(spec.weightFrontRatio * 100)}%), ` +
      `drag=${this.dragCoefficient.toFixed(3)}, ${Math.round(rpmAtTop)} об/мин на ${spec.topSpeedKmh} км/ч`,
    );

    this.snapshot();
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
  }

  /** Доля максимального момента на данных оборотах (простая кусочно-линейная кривая). */
  private torqueFactorAt(rpm: number): number {
    const s = this.spec;
    if (rpm < s.peakTorqueRpm) return THREE.MathUtils.lerp(s.torqueCurveLow, 1, rpm / s.peakTorqueRpm);
    const t = (rpm - s.peakTorqueRpm) / (s.redlineRpm - s.peakTorqueRpm);
    return THREE.MathUtils.lerp(1, 0.72, t);
  }

  /** Вызывается в фиксированном шаге ДО world.step(). */
  preStep(c: CarControls, dt: number): void {
    const spec = this.spec;
    const ctrl = this.controller;

    // --- Скорость вдоль оси машины ---
    const lv = this.body.linvel();
    const vel = this.tmpV.set(lv.x, lv.y, lv.z);
    const rot = this.body.rotation();
    this.tmpQ.set(rot.x, rot.y, rot.z, rot.w);
    const fwd = this.tmpV2.copy(LOCAL_FWD).applyQuaternion(this.tmpQ);
    this.speedMs = vel.dot(fwd);
    const absSpeed = Math.abs(this.speedMs);

    // --- Задний ход: тормоз на месте включает R, газ возвращает D ---
    // Задний ход — только если тормоз держат на месте дольше REVERSE_DELAY: после резкого
    // торможения машина не уезжает назад сама (по журналу так терялись секунды на старте).
    const holdingBrakeStill = !this.reverse && absSpeed < 1.0 && c.brake > 0.1 && c.throttle < 0.1;
    this.reverseHold = holdingBrakeStill ? this.reverseHold + dt : 0;
    if (holdingBrakeStill && this.reverseHold >= REVERSE_DELAY) this.reverse = true;
    if (this.reverse && c.throttle > 0.1 && this.speedMs > -1.0) this.reverse = false;
    const drive = this.reverse ? c.brake : c.throttle;
    const brakeIn = this.reverse ? c.throttle : c.brake;

    // --- Автоматическая КПП ---
    const wheelRpm = (absSpeed / (2 * Math.PI * spec.wheelRadius)) * 60;
    if (this.reverse) {
      this.gear = -1;
    } else {
      if (this.gear < 1) this.gear = 1;
      this.shiftTimer = Math.max(0, this.shiftTimer - dt);
      const ratioNow = spec.gearRatios[this.gear - 1] * spec.finalDrive;
      const rpmNow = wheelRpm * ratioNow;
      if (this.shiftTimer === 0) {
        if (rpmNow > spec.redlineRpm * 0.93 && this.gear < spec.gearRatios.length) {
          this.gear++;
          this.shiftTimer = 0.22;
        } else if (rpmNow < spec.redlineRpm * 0.42 && this.gear > 1) {
          this.gear--;
          this.shiftTimer = 0.15;
        }
      }
    }
    const ratio = (this.reverse ? spec.reverseRatio : spec.gearRatios[this.gear - 1]) * spec.finalDrive;
    const wheelDrivenRpm = wheelRpm * ratio;
    // На холостых обороты «подвешиваем» к газу, чтобы был звук и стартовая тяга.
    const targetRpm = Math.max(spec.idleRpm + drive * 2500 * (absSpeed < 3 ? 1 : 0), wheelDrivenRpm);
    this.rpm = THREE.MathUtils.clamp(THREE.MathUtils.lerp(this.rpm, targetRpm, 0.25), spec.idleRpm, spec.redlineRpm);

    // --- Момент двигателя ---
    let torqueFactor = this.torqueFactorAt(this.rpm);
    if (wheelDrivenRpm >= spec.redlineRpm) torqueFactor = 0; // отсечка
    const shifting = !this.reverse && this.shiftTimer > 0.07;
    // Ограничение скорости от повреждений: тяга плавно уходит в ноль за 3 м/с до лимита.
    const vCap = (spec.topSpeedKmh / 3.6) * this.damage.topSpeedFactor;
    const capFactor = THREE.MathUtils.clamp((vCap - absSpeed) / 3, 0, 1);
    const wheelForce = shifting
      ? 0
      : ((spec.maxTorque * torqueFactor * ratio) / spec.wheelRadius) * drive * this.damage.engineFactor * capFactor;
    const signedForce = this.reverse ? -wheelForce : wheelForce;
    this.engineRunning = !this.damage.wrecked;
    this.throttleOut = shifting || !this.engineRunning ? 0 : drive * capFactor;
    if (!this.engineRunning) this.rpm = 0;

    let front = 0, rear = 0;
    switch (spec.drivetrain) {
      case 'FWD': front = 0.5; break;
      case 'RWD': rear = 0.5; break;
      case 'AWD': {
        const rb = spec.awdRearBias ?? 0.5;
        rear = rb * 0.5;
        front = (1 - rb) * 0.5;
        break;
      }
    }
    ctrl.setWheelEngineForce(WHEEL_FL, signedForce * front);
    ctrl.setWheelEngineForce(WHEEL_FR, signedForce * front);
    ctrl.setWheelEngineForce(WHEEL_RL, signedForce * rear);
    ctrl.setWheelEngineForce(WHEEL_RR, signedForce * rear);

    // --- Руль: сглаживание + уменьшение угла на скорости + увод от повреждений ---
    const speedT = THREE.MathUtils.clamp(absSpeed / 45, 0, 1);
    let maxAngle = spec.maxSteerAngle * THREE.MathUtils.lerp(1, spec.highSpeedSteerFactor, speedT);
    // Ограничитель по сцеплению (как в аркадных гонках): на скорости колёса не поворачиваются
    // дальше угла, при котором шины ещё держат: L·a_пред / v² + запас на увод.
    // Иначе «до упора» с клавиатуры даёт снос передней оси и гасит скорость в повороте.
    if (c.steerAssist && absSpeed > 5) {
      const wheelbase = spec.wheelBaseFront + spec.wheelBaseRear;
      maxAngle = Math.min(maxAngle, (wheelbase * spec.aiMaxLateral) / (absSpeed * absSpeed) + STEER_SLIP_MARGIN);
    }
    // Руль нарастает плавно в долях от допустимого угла: от 0 до упора за ~1/STEER_RAMP_IN с,
    // возврат быстрее. Короткое нажатие клавиши — небольшой поворот, долгое — полный.
    // Для стика и ИИ — прежний предел скорости поворота колёс 2.5 рад/с (в долях текущего угла).
    const analogRate = Math.min(50, 2.5 / Math.max(maxAngle, 0.01));
    const rampRate = (c.digitalSteer
      ? (Math.abs(c.steer) < Math.abs(this.steerCurrent) || c.steer * this.steerCurrent < 0 ? STEER_RAMP_OUT : STEER_RAMP_IN)
      : analogRate) * dt;
    this.steerCurrent += THREE.MathUtils.clamp(c.steer - this.steerCurrent, -rampRate, rampRate);
    const steerAngle = STEER_SIGN * THREE.MathUtils.clamp(this.steerCurrent + this.damage.steerBias, -1, 1) * maxAngle;
    ctrl.setWheelSteering(WHEEL_FL, steerAngle);
    ctrl.setWheelSteering(WHEEL_FR, steerAngle);

    // --- Тормоза ---
    const engineBrake = drive < 0.05 ? 0.6 : 0;
    const serviceBrake = brakeIn * spec.maxBrakeForce + engineBrake;
    ctrl.setWheelBrake(WHEEL_FL, serviceBrake);
    ctrl.setWheelBrake(WHEEL_FR, serviceBrake);
    const rearBrake = c.handbrake ? spec.handbrakeForce : serviceBrake;
    this.brakeLightsOn = brakeIn > 0.05 || c.handbrake;
    this.reverseLightsOn = this.reverse;
    ctrl.setWheelBrake(WHEEL_RL, rearBrake);
    ctrl.setWheelBrake(WHEEL_RR, rearBrake);

    // --- Ручник: срезаем боковое сцепление задней оси → занос ---
    const rearSide = c.handbrake ? spec.handbrakeSideFrictionStiffnessRear : spec.sideFrictionStiffnessRear;
    const rearSlip = c.handbrake ? spec.handbrakeFrictionSlipRear : spec.frictionSlipRear;
    ctrl.setWheelSideFrictionStiffness(WHEEL_RL, rearSide);
    ctrl.setWheelSideFrictionStiffness(WHEEL_RR, rearSide);
    ctrl.setWheelFrictionSlip(WHEEL_RL, rearSlip);
    ctrl.setWheelFrictionSlip(WHEEL_RR, rearSlip);

    // --- Подвеска / лучи колёс ---
    ctrl.updateVehicle(dt);

    this.wheelsInContact = 0;
    for (let i = 0; i < 4; i++) if (ctrl.wheelIsInContact(i)) this.wheelsInContact++;

    // --- Аэродинамика: сопротивление ~v² и прижим (только на земле) ---
    const speed = vel.length();
    if (speed > 0.1) {
      const dragImpulse = vel.clone().multiplyScalar(-this.dragCoefficient * (1 - DRAFT_MAX * this.draft) * speed * dt);
      this.body.applyImpulse({ x: dragImpulse.x, y: dragImpulse.y, z: dragImpulse.z }, true);
    }
    const up = this.tmpV2.copy(WORLD_UP).applyQuaternion(this.tmpQ);
    if (this.wheelsInContact > 0) {
      const df = spec.downforceCoefficient * this.speedMs * this.speedMs * dt;
      this.body.applyImpulse({ x: -up.x * df, y: -up.y * df, z: -up.z * df }, true);
    }

    // --- Стабилизатор: мягко возвращает кузов «колёсами вниз» (аркадная устойчивость) ---
    const axis = new THREE.Vector3().crossVectors(up, WORLD_UP); // |axis| = sin(наклона)
    const k = spec.mass * (this.wheelsInContact > 0 ? 3.0 : 5.0);
    this.body.applyTorqueImpulse({ x: axis.x * k * dt, y: 0, z: axis.z * k * dt }, true);
  }

  /** Вызывается в фиксированном шаге ПОСЛЕ world.step(). */
  postStep(dt: number): void {
    const lv = this.body.linvel();
    const dvx = lv.x - this.prevVel.x;
    const dvy = lv.y - this.prevVel.y + 9.81 * dt; // вычитаем ожидаемое влияние гравитации
    const dvz = lv.z - this.prevVel.z;
    this.damage.registerVelocityChange(Math.hypot(dvx, dvz), Math.abs(dvy), dt);
    this.prevVel.set(lv.x, lv.y, lv.z);
    this.wheelSpin = (this.wheelSpin + (this.speedMs * dt) / this.spec.wheelRadius) % (Math.PI * 2);
    this.snapshot();
  }

  /** Скорость тела изменили снаружи (помощь у борта) — не считать это ударом на следующем шаге. */
  syncVelocity(): void {
    const lv = this.body.linvel();
    this.prevVel.set(lv.x, lv.y, lv.z);
  }

  private snapshot(): void {
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currRot.set(r.x, r.y, r.z, r.w);
  }

  getInterpolated(alpha: number, outPos: THREE.Vector3, outRot: THREE.Quaternion): void {
    outPos.lerpVectors(this.prevPos, this.currPos, alpha);
    outRot.slerpQuaternions(this.prevRot, this.currRot, alpha);
  }

  setGhost(on: boolean): void {
    this.ghost = on;
    this.chassisCollider.setCollisionGroups(on ? GROUPS_GHOST : GROUPS_CAR);
  }

  /** Удалить машину из мира (контроллер + тело вместе с коллайдером). */
  dispose(world: RAPIER.World): void {
    world.removeVehicleController(this.controller);
    world.removeRigidBody(this.body);
  }

  /** Поставить машину на колёса на текущем месте, сохранив направление. */
  resetUpright(): void {
    const t = this.body.translation();
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(this.currRot);
    const yaw = Math.atan2(-fwd.z, fwd.x);
    this.teleport(new THREE.Vector3(t.x, t.y + 1.5, t.z), yaw);
  }

  teleport(pos: THREE.Vector3, yaw: number): void {
    const q = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, yaw);
    this.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.prevVel.set(0, 0, 0);
    this.steerCurrent = 0;
    this.reverse = false;
    this.gear = 1;
    this.snapshot();
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
  }
}
