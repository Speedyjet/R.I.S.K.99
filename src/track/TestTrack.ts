import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

/**
 * Тестовый полигон «стадион»: две прямые (разгонная 300 м) + два затяжных поворота R=80 м,
 * трамплин на нижней прямой, бетонные борта-коллайдеры по обеим сторонам дороги.
 * Плоскость XZ, движение по нижней прямой — в направлении +X.
 */
export interface SpawnPoint {
  position: THREE.Vector3;
  yaw: number;
}

const STRAIGHT = 300;
const RADIUS = 80;
const ROAD_HALF_WIDTH = 9;
const WALL_HEIGHT = 1.2;
const WALL_THICK = 0.6;

export class TestTrack {
  readonly group = new THREE.Group();
  readonly spawns: SpawnPoint[];
  private readonly centerline: THREE.Vector3[] = [];

  constructor(world: RAPIER.World) {
    this.buildCenterline();
    this.buildGround(world);
    this.buildRoadAndWalls(world);
    this.buildRamp(world, -20);
    this.buildStartLine(-120);

    this.spawns = [
      { position: new THREE.Vector3(-140, 1.2, -RADIUS - 3.5), yaw: 0 },
      { position: new THREE.Vector3(-140, 1.2, -RADIUS + 3.5), yaw: 0 },
    ];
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
      const len = seg.length() + 0.4; // небольшое перекрытие, чтобы не было щелей
      const yaw = Math.atan2(-seg.z, seg.x);
      const segNormal = new THREE.Vector3(-seg.z, 0, seg.x).normalize();
      const mid = p.clone().add(next).multiplyScalar(0.5);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      for (const side of [-1, 1]) {
        const wc = mid.clone().addScaledVector(segNormal, side * (ROAD_HALF_WIDTH + WALL_THICK / 2 + 0.3));
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(len / 2, WALL_HEIGHT / 2, WALL_THICK / 2)
            .setTranslation(wc.x, WALL_HEIGHT / 2, wc.z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setFriction(0.1)
            .setRestitution(0.2),
        );
        const mesh = new THREE.Mesh(wallGeo, i % 2 === 0 ? wallMatA : wallMatB);
        mesh.scale.set(len, WALL_HEIGHT, WALL_THICK);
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
    const hx = 6, hy = 1, hz = 5;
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
