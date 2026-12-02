import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

import type { RaceTrack, TrackSample } from './RaceTrack';

/**
 * Тестовый полигон «стадион»: две прямые (разгонная 300 м) + два затяжных поворота R=80 м,
 * трамплин на нижней прямой, бетонные борта-коллайдеры по обеим сторонам дороги.
 * Плоскость XZ, движение по нижней прямой — в направлении +X.
 */
export type { SpawnPoint } from './RaceTrack';
import type { SpawnPoint } from './RaceTrack';

const STRAIGHT = 300;
const RADIUS = 80;
const ROAD_HALF_WIDTH = 9;
const WALL_HEIGHT = 1.2;
/** Высота коллайдера борта: невидимая стенка выше бетонного блока, чтобы на ~200 км/ч не перелетать. */
const WALL_COLLIDER_HEIGHT = 4;
const WALL_THICK = 0.6;
const START_LINE_X = -120;
const WALL_ROUND = 0.25;

export class TestTrack implements RaceTrack {
  readonly id = 'polygon';
  readonly name = 'Полигон';
  readonly center = new THREE.Vector3(0, 0, 0);
  readonly radius = 260;
  readonly racingLineOffset = 4; // оба поворота правые — внутренняя траектория
  readonly skyColor = 0x9cc4e4;
  readonly group = new THREE.Group();
  readonly spawns: SpawnPoint[];
  private readonly centerline: THREE.Vector3[] = [];
  /** Накопленная длина до каждой точки осевой линии. */
  private readonly cumulative: number[] = [];
  /** Длина круга по осевой (м). */
  length = 0;
  /** Дистанция от точки 0 осевой до стартовой линии. */
  private startS = 0;

  constructor(world: RAPIER.World) {
    this.buildCenterline();
    this.measureCenterline();
    this.buildGround(world);
    this.buildRoadAndWalls(world);
    this.buildRamp(world, -20);
    this.buildStartLine(START_LINE_X);
    this.startS = START_LINE_X - (-STRAIGHT / 2); // стартовая линия — на нижней прямой, начинающейся в точке 0

    // Стартовая решётка: ряды по 2 машины позади стартовой линии, шаг ряда 10 м.
    this.spawns = [0, 1, 2, 3, 4, 5].map((i) => ({
      position: new THREE.Vector3(-140 - Math.floor(i / 2) * 10, 1.2, -RADIUS + (i % 2 === 0 ? -3.5 : 3.5)),
      yaw: 0,
    }));
  }

  private buildCenterline(): void {
    const h = STRAIGHT / 2;
    const pts = this.centerline;
    const straightSeg = 12;
    const arcSeg = 32;
    // Нижняя прямая: (-h,-R) → (h,-R)
    for (let i = 0; i < straightSeg; i++) pts.push(new THREE.Vector3(-h + (STRAIGHT * i) / straightSeg, 0, -RADIUS));
    // Правый поворот вокруг (h,0): угол от -90° до +90°
    for (let i = 0; i < arcSeg; i++) {
      const a = -Math.PI / 2 + (Math.PI * i) / arcSeg;
      pts.push(new THREE.Vector3(h + Math.cos(a) * RADIUS, 0, Math.sin(a) * RADIUS));
    }
    // Верхняя прямая: (h,R) → (-h,R)
    for (let i = 0; i < straightSeg; i++) pts.push(new THREE.Vector3(h - (STRAIGHT * i) / straightSeg, 0, RADIUS));
    // Левый поворот вокруг (-h,0): от +90° до +270°
    for (let i = 0; i < arcSeg; i++) {
      const a = Math.PI / 2 + (Math.PI * i) / arcSeg;
      pts.push(new THREE.Vector3(-h + Math.cos(a) * RADIUS, 0, Math.sin(a) * RADIUS));
    }
  }

  private measureCenterline(): void {
    const pts = this.centerline;
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      this.cumulative.push(s);
      s += pts[i].distanceTo(pts[(i + 1) % pts.length]);
    }
    this.length = s;
  }

  /**
   * Прогресс по кругу 0..1 от стартовой линии (по проекции на ближайший сегмент осевой).
   * 0.98 — чуть до линии, 0.02 — сразу после неё.
   */
  progressAt(pos: THREE.Vector3): number {
    const pts = this.centerline;
    const n = pts.length;
    let bestD2 = Infinity;
    let bestS = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const abx = b.x - a.x, abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      const t = Math.max(0, Math.min(1, ((pos.x - a.x) * abx + (pos.z - a.z) * abz) / len2));
      const px = a.x + abx * t - pos.x, pz = a.z + abz * t - pos.z;
      const d2 = px * px + pz * pz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestS = this.cumulative[i] + Math.sqrt(len2) * t;
      }
    }
    const rel = (bestS - this.startS) / this.length;
    return rel - Math.floor(rel);
  }

  /**
   * Точка осевой на прогрессе progress (0..1 от старта, любые значения — по модулю)
   * со смещением offset вправо по ходу движения (м). Для ИИ: полосы и упреждение.
   */
  sampleAt(progress: number, offset = 0, out?: TrackSample): TrackSample {
    const res = out ?? { position: new THREE.Vector3(), tangent: new THREE.Vector3() };
    const pts = this.centerline;
    const n = pts.length;
    let sPos = (this.startS + progress * this.length) % this.length;
    if (sPos < 0) sPos += this.length;
    let i = n - 1;
    for (let k = 1; k < n; k++) {
      if (this.cumulative[k] > sPos) { i = k - 1; break; }
    }
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const segLen = a.distanceTo(b);
    const t = segLen > 0 ? (sPos - this.cumulative[i]) / segLen : 0;
    res.tangent.subVectors(b, a).normalize();
    res.position.lerpVectors(a, b, t);
    // вправо от направления движения: (−tz, 0, tx)
    res.position.x += -res.tangent.z * offset;
    res.position.z += res.tangent.x * offset;
    return res;
  }

  /** Половина ширины дороги (м) — для полос ИИ. */
  get roadHalfWidth(): number {
    return ROAD_HALF_WIDTH;
  }

  /** Внутренняя грань бортов на прямых (в углах многоугольника борт дальше — там помощь не включится). */
  get wallDistance(): number {
    return ROAD_HALF_WIDTH + 0.3;
  }

  private buildGround(world: RAPIER.World): void {
    const size = { x: 420, z: 260 };
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(size.x, 0.5, size.z).setTranslation(0, -0.5, 0).setFriction(0.9),
    );
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(size.x * 2, size.z * 2).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x4f7a3a }),
    );
    grass.receiveShadow = true;
    this.group.add(grass);
  }

  private buildRoadAndWalls(world: RAPIER.World): void {
    const n = this.centerline.length;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const asphalt = new THREE.Color(0x3a3b40);
    const asphaltAlt = new THREE.Color(0x35363b);

    const wallMatA = new THREE.MeshLambertMaterial({ color: 0xd9d6cc });
    const wallMatB = new THREE.MeshLambertMaterial({ color: 0xc23b2a });
    const wallGeo = new THREE.BoxGeometry(1, 1, 1);

    for (let i = 0; i < n; i++) {
      const p = this.centerline[i];
      const prev = this.centerline[(i - 1 + n) % n];
      const next = this.centerline[(i + 1) % n];
      const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
      const normal = new THREE.Vector3(-tangent.z, 0, tangent.x); // вправо от направления движения
      const l = p.clone().addScaledVector(normal, -ROAD_HALF_WIDTH);
      const r = p.clone().addScaledVector(normal, ROAD_HALF_WIDTH);
      positions.push(l.x, 0.02, l.z, r.x, 0.02, r.z);
      const c = i % 2 === 0 ? asphalt : asphaltAlt;
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      const a = i * 2, b = a + 1, c2 = ((i + 1) % n) * 2, d = c2 + 1;
      indices.push(a, b, c2, b, d, c2); // обход против часовой при взгляде сверху → нормаль +Y

      // Борт на сегменте p → next
      const seg = new THREE.Vector3().subVectors(next, p);
      // Коллайдер — ровно по сегменту, со скруглёнными краями: удлинённые прямоугольные блоки
      // торчали «зубьями» на внутренней стороне поворота, и машина ловила их почти в лоб.
      const len = seg.length();
      const visLen = len + 0.4; // визуально — с перекрытием, чтобы не было щелей
      const yaw = Math.atan2(-seg.z, seg.x);
      const segNormal = new THREE.Vector3(-seg.z, 0, seg.x).normalize();
      const mid = p.clone().add(next).multiplyScalar(0.5);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      for (const side of [-1, 1]) {
        const wc = mid.clone().addScaledVector(segNormal, side * (ROAD_HALF_WIDTH + WALL_THICK / 2 + 0.3));
        world.createCollider(
          RAPIER.ColliderDesc.roundCuboid(len / 2 - WALL_ROUND, WALL_COLLIDER_HEIGHT / 2 - WALL_ROUND, WALL_THICK / 2 - WALL_ROUND, WALL_ROUND)
            .setTranslation(wc.x, WALL_COLLIDER_HEIGHT / 2, wc.z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setFriction(0.1)
            .setRestitution(0), // без отскока: машина скользит вдоль борта, а не отлетает
        );
        const mesh = new THREE.Mesh(wallGeo, i % 2 === 0 ? wallMatA : wallMatB);
        mesh.scale.set(visLen, WALL_HEIGHT, WALL_THICK);
        mesh.position.set(wc.x, WALL_HEIGHT / 2, wc.z);
        mesh.quaternion.copy(q);
        mesh.castShadow = true;
        this.group.add(mesh);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const road = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    road.receiveShadow = true;
    this.group.add(road);
  }

  /** Трамплин-клин на нижней прямой (подъём по +X, высота кромки ~2.5 м). */
  private buildRamp(world: RAPIER.World, x: number): void {
    const hx = 6, hy = 1, hz = 2.5; // только центр дороги: полосы трафика (±4.5 м) идут мимо
    const angle = THREE.MathUtils.degToRad(12);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle);
    // Подбираем высоту так, чтобы нижняя кромка верхней грани лежала на уровне земли.
    const cy = hx * Math.sin(angle) - hy * Math.cos(angle);
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(x, cy, -RADIUS)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setFriction(0.9),
    );
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2),
      new THREE.MeshLambertMaterial({ color: 0xe0a526 }),
    );
    mesh.position.set(x, cy, -RADIUS);
    mesh.quaternion.copy(q);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildStartLine(x: number): void {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, ROAD_HALF_WIDTH * 2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }),
    );
    mesh.position.set(x, 0.03, -RADIUS);
    this.group.add(mesh);
  }
}
