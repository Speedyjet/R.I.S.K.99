import * as THREE from 'three';
import type { Car } from '../physics/Car';

/**
 * Low-poly модель вымышленного спорткара: композит «клиновидный нос + широкая корма + антикрыло».
 * Никаких узнаваемых силуэтов реальных марок. Оси модели совпадают с осями шасси (+X вперёд).
 */
function taperedBox(len: number, h: number, w: number, topLenScale: number, topWScale: number, topShiftX = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(len, h, w);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) {
      p.setX(i, p.getX(i) * topLenScale + topShiftX);
      p.setZ(i, p.getZ(i) * topWScale);
    }
  }
  g.computeVertexNormals();
  return g;
}

const TAIL_OFF = 0x6a1010; // габариты (тусклый красный)
const TAIL_ON = 0xff2a1a; // стоп-сигнал
const REVERSE_OFF = 0x3a3a3a;
const REVERSE_ON = 0xffffff;

export class CarModel {
  readonly root = new THREE.Group();
  private readonly steerPivots: THREE.Group[] = [];
  private readonly spinners: THREE.Mesh[] = [];
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpRot = new THREE.Quaternion();
  private readonly tailMat = new THREE.MeshBasicMaterial({ color: TAIL_OFF });
  private readonly reverseMat = new THREE.MeshBasicMaterial({ color: REVERSE_OFF });

  constructor(private readonly car: Car) {
    const s = car.spec;
    const [hx, hy, hz] = s.chassisHalfExtents;
    const bodyMat = new THREE.MeshLambertMaterial({ color: s.bodyColor, flatShading: true });
    const accentMat = new THREE.MeshLambertMaterial({ color: s.accentColor, flatShading: true });
    const glassMat = new THREE.MeshLambertMaterial({ color: 0x1d2a38, flatShading: true });
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff6c8 });
    // Материалы фонарей — свои у каждой машины, т.к. меняем цвет в sync().
    const tailMat = this.tailMat;
    const reverseMat = this.reverseMat;

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      this.root.add(m);
      return m;
    };

    // Нижняя часть кузова — клин: верх короче и сдвинут назад (низкий нос)
    add(taperedBox(hx * 2, hy * 1.4, hz * 2, 0.86, 0.96, -0.12), bodyMat, 0, -hy * 0.1, 0);
    // Носовой обтекатель
    add(taperedBox(0.6, hy * 0.7, hz * 1.9, 0.5, 0.9, -0.12), bodyMat, hx - 0.05, -hy * 0.35, 0);
    // Кабина со скошенными стойками
    add(taperedBox(hx * 0.95, hy * 1.2, hz * 1.6, 0.62, 0.82, -0.1), glassMat, -hx * 0.12, hy * 1.2, 0);
    // Крыша кабины цвета кузова
    add(new THREE.BoxGeometry(hx * 0.55, 0.06, hz * 1.3), bodyMat, -hx * 0.18, hy * 1.85, 0);
    // Боковые полосы-акценты
    for (const z of [-hz - 0.005, hz + 0.005]) add(new THREE.BoxGeometry(hx * 1.7, 0.08, 0.02), accentMat, -0.05, 0, z);
    // Антикрыло на стойках
    if (s.spoiler !== false) {
      add(new THREE.BoxGeometry(0.35, 0.05, hz * 1.9), accentMat, -hx + 0.2, hy * 1.6, 0);
      for (const z of [-hz * 0.6, hz * 0.6]) add(new THREE.BoxGeometry(0.08, 0.35, 0.05), accentMat, -hx + 0.25, hy * 1.2, z);
    }
    // Фары и фонари
    for (const z of [-hz * 0.65, hz * 0.65]) {
      add(new THREE.BoxGeometry(0.05, 0.1, 0.35), lightMat, hx + 0.01, -hy * 0.05, z);
      // Задний блок: внешняя часть — габарит/стоп, внутренняя — задний ход
      add(new THREE.BoxGeometry(0.05, 0.12, 0.32), tailMat, -hx - 0.01, hy * 0.25, z + Math.sign(z) * 0.07);
      add(new THREE.BoxGeometry(0.05, 0.12, 0.12), reverseMat, -hx - 0.01, hy * 0.25, z - Math.sign(z) * 0.17);
    }

    // Колёса: steerPivot (поворот вокруг Y) → spinner (вращение вокруг оси Z)
    const tireGeo = new THREE.CylinderGeometry(s.wheelRadius, s.wheelRadius, s.wheelWidth, 12).rotateX(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(s.wheelRadius * 0.6, s.wheelRadius * 0.6, s.wheelWidth + 0.01, 6).rotateX(Math.PI / 2);
    const tireMat = new THREE.MeshLambertMaterial({ color: 0x18181a, flatShading: true });
    const rimMat = new THREE.MeshLambertMaterial({ color: 0xb8bcc4, flatShading: true });
    for (let i = 0; i < 4; i++) {
      const pivot = new THREE.Group();
      const spinner = new THREE.Mesh(tireGeo, tireMat);
      spinner.castShadow = true;
      spinner.add(new THREE.Mesh(rimGeo, rimMat)); // шестигранный диск делает вращение заметным
      pivot.add(spinner);
      this.root.add(pivot);
      this.steerPivots.push(pivot);
      this.spinners.push(spinner);
    }
  }

  /** Полупрозрачность «призрака» (после финиша). */
  setGhost(on: boolean): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          m.transparent = on;
          m.opacity = on ? 0.35 : 1;
          m.depthWrite = !on;
        }
        o.castShadow = !on;
      }
    });
  }

  /** Убрать модель со сцены и освободить GPU-ресурсы. */
  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const m = o.material as THREE.Material | THREE.Material[];
        (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
      }
    });
  }

  /** Синхронизация с физикой: кузов — интерполированно, колёса — по данным подвески Rapier. */
  sync(alpha: number): void {
    this.car.getInterpolated(alpha, this.tmpPos, this.tmpRot);
    this.root.position.copy(this.tmpPos);
    this.root.quaternion.copy(this.tmpRot);

    const ctrl = this.car.controller;
    const spec = this.car.spec;
    for (let i = 0; i < 4; i++) {
      const conn = ctrl.wheelChassisConnectionPointCs(i);
      const susp = ctrl.wheelSuspensionLength(i) ?? spec.suspensionRestLength;
      const pivot = this.steerPivots[i];
      if (conn) pivot.position.set(conn.x, conn.y - susp, conn.z); // направление подвески = (0,-1,0)
      pivot.rotation.y = ctrl.wheelSteering(i) ?? 0;
      // Качение вперёд (+X) = вращение вокруг +Z с отрицательным углом.
      this.spinners[i].rotation.z = -this.car.wheelSpin;
    }

    this.tailMat.color.setHex(this.car.brakeLightsOn ? TAIL_ON : TAIL_OFF);
    this.reverseMat.color.setHex(this.car.reverseLightsOn ? REVERSE_ON : REVERSE_OFF);
  }
}
