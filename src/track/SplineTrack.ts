import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { TrackSpec } from '../data/tracks';
import type { RaceTrack, SpawnPoint, TrackSample } from './RaceTrack';

const STEP = 4; // шаг осевой (м)
const WALL_THICK = 0.6;
const WALL_VIS_HEIGHT = 1.2;
const WALL_COLLIDER_HEIGHT = 4; // невидимая стенка выше блока — не перелететь
const WALL_ROUND = 0.25;
const WALL_GAP = 0.6; // от края асфальта до борта
const UP = new THREE.Vector3(0, 1, 0);
/**
 * Уровни поворотов для предупреждений (по журналу: на 200+ км/ч и R 75 м уже нужен тормоз):
 *  2 — тугой (R < 55 м): серьёзный тормоз — красные щиты за 160/120/80/40 м, красно-белый борт;
 *  1 — средний (R < 110 м): сбросить газ / подтормозить — жёлтые щиты за 100/60 м, жёлто-чёрный борт.
 */
const HARD_RADIUS = 55;
const WARN_RADIUS = 110;
const SIGN_BACK_M: Record<1 | 2, number[]> = { 1: [100, 60], 2: [160, 120, 80, 40] };
const STRIPES: Record<1 | 2, [THREE.Color, THREE.Color]> = {
  1: [new THREE.Color(0xe8b020), new THREE.Color(0x1e1e1e)],
  2: [new THREE.Color(0xc8261c), new THREE.Color(0xf0eee8)],
};
const SIGN_COLORS: Record<1 | 2, { board: number; chevron: number }> = {
  1: { board: 0xf2c230, chevron: 0x151515 },
  2: { board: 0xd63a2a, chevron: 0xf4f2ec },
};

/**
 * Трасса из данных (TrackSpec): осевая — замкнутая Catmull-Rom кривая с рельефом.
 * Дорога — trimesh-коллайдер по осевой (подъёмы/спуски), борта — скруглённые блоки
 * вдоль обоих краёв с наклоном по дороге, визуал — меши и instanced-деревья.
 */
export class SplineTrack implements RaceTrack {
  readonly id: string;
  readonly name: string;
  readonly group = new THREE.Group();
  readonly spawns: SpawnPoint[] = [];
  readonly roadHalfWidth: number;
  readonly wallDistance: number;
  readonly center = new THREE.Vector3();
  radius = 0;
  length = 0;
  readonly racingLineOffset = 0;
  readonly skyColor: number;

  /** Осевая (мировые координаты), касательные (горизонтальные) и вправо. */
  private readonly pts: THREE.Vector3[] = [];
  private readonly tan: THREE.Vector3[] = [];
  private readonly right: THREE.Vector3[] = [];
  private readonly cumulative: number[] = [];
  /** Кривизна в точке: радиус (м) и сторона поворота (+1 вправо, −1 влево). */
  private readonly turnRadius: number[] = [];
  private readonly turnSide: number[] = [];
  /** Уровень поворота в точке (0 — прямо/пологий, 1 — средний, 2 — тугой), по всему повороту — максимум. */
  private readonly cornerLevel: (0 | 1 | 2)[] = [];

  constructor(world: RAPIER.World, readonly spec: TrackSpec) {
    this.id = spec.id;
    this.name = spec.name;
    this.roadHalfWidth = spec.roadHalfWidth;
    this.wallDistance = spec.roadHalfWidth + WALL_GAP;
    this.skyColor = spec.colors.sky;
    this.buildCenterline();
    this.buildRoad(world);
    this.measureCurvature();
    this.buildWalls(world);
    this.buildCornerSigns();
    this.buildGroundAndScenery(world);
    this.buildStartLine();
    this.buildSpawns();
  }

  // ------------------------------------------------------------------ геометрия

  private buildCenterline(): void {
    const { x: ox, z: oz } = this.spec.offset;
    const ctrl = this.spec.points.map(([x, y, z]) => new THREE.Vector3(x + ox, y, z + oz));
    const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal');
    const n = Math.max(16, Math.round(curve.getLength() / STEP));
    const spaced = curve.getSpacedPoints(n); // n + 1 точка, последняя = первая
    for (let i = 0; i < n; i++) this.pts.push(spaced[i]);

    let s = 0;
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const prev = this.pts[(i - 1 + n) % n];
      const next = this.pts[(i + 1) % n];
      const t = new THREE.Vector3(next.x - prev.x, 0, next.z - prev.z).normalize();
      this.tan.push(t);
      this.right.push(new THREE.Vector3(-t.z, 0, t.x));
      this.cumulative.push(s);
      s += this.pts[i].distanceTo(next);
      box.expandByPoint(this.pts[i]);
    }
    this.length = s;
    box.getCenter(this.center);
    this.radius = box.getSize(new THREE.Vector3()).length() / 2;
  }

  /** Радиус и сторона поворота в каждой точке (по касательным ±12 м). */
  private measureCurvature(): void {
    const n = this.pts.length;
    const k = 3;
    for (let i = 0; i < n; i++) {
      const a = this.tan[(i - k + n) % n];
      const b = this.tan[(i + k) % n];
      const ang = Math.acos(Math.max(-1, Math.min(1, a.dot(b))));
      this.turnRadius.push(ang > 1e-4 ? (2 * k * STEP) / ang : Infinity);
      // знак: поворот направо — касательная поворачивается к «вправо» (−tz, tx)
      this.turnSide.push(Math.sign(-a.z * b.x + a.x * b.z) || 1);
    }
    // уровень каждой точки, затем каждому повороту (непрерывному участку) — его максимум
    const raw = this.turnRadius.map((r) => (r < HARD_RADIUS ? 2 : r < WARN_RADIUS ? 1 : 0) as 0 | 1 | 2);
    this.cornerLevel.push(...raw);
    const start = raw.findIndex((v) => v === 0); // начинаем обход с прямого участка
    if (start < 0) return;
    for (let k = 0; k < n; ) {
      const i = (start + k) % n;
      if (raw[i] === 0) { k++; continue; }
      const zone: number[] = [];
      while (k < n && raw[(start + k) % n] !== 0) zone.push((start + k++) % n);
      const level = Math.max(...zone.map((z) => raw[z])) as 1 | 2;
      for (const z of zone) this.cornerLevel[z] = level;
    }
  }

  /** Точка в повороте с предупреждением (средний или тугой). */
  private isTight(i: number): boolean {
    return this.cornerLevel[i] > 0;
  }

  /**
   * Щиты-шевроны на внешней стороне поворота: заранее (SIGN_BACK_M — дальше для тугих)
   * и через весь поворот каждые ~16 м. Стрелка — в сторону поворота, цвет — по уровню.
   */
  private buildCornerSigns(): void {
    const n = this.pts.length;
    const board = new THREE.BoxGeometry(0.12, 1.1, 2.2);
    const shape = new THREE.Shape();
    // шеврон «>» в плоскости XY, ширина 1.6 м, высота 0.9 м
    shape.moveTo(-0.5, 0.45); shape.lineTo(-0.1, 0.45); shape.lineTo(0.5, 0); shape.lineTo(-0.1, -0.45); shape.lineTo(-0.5, -0.45); shape.lineTo(0.1, 0);
    shape.closePath();
    const chevGeo = new THREE.ShapeGeometry(shape);
    const mats = {
      1: { board: new THREE.MeshLambertMaterial({ color: SIGN_COLORS[1].board }), chev: new THREE.MeshBasicMaterial({ color: SIGN_COLORS[1].chevron, side: THREE.DoubleSide }) },
      2: { board: new THREE.MeshLambertMaterial({ color: SIGN_COLORS[2].board }), chev: new THREE.MeshBasicMaterial({ color: SIGN_COLORS[2].chevron, side: THREE.DoubleSide }) },
    } as const;
    const off = this.roadHalfWidth + WALL_GAP + WALL_THICK + 0.2;
    const placed = new Set<number>();
    const put = (i: number, side: number, level: 1 | 2): void => {
      if (placed.has(i)) return;
      placed.add(i);
      const boardMat = mats[level].board;
      const chevMat = mats[level].chev;
      const p = this.pts[i];
      const outer = -side; // внешняя сторона — противоположная повороту
      const pos = p.clone().addScaledVector(this.right[i], outer * off).setY(p.y + 1.9);
      const sign = new THREE.Group();
      sign.add(new THREE.Mesh(board, boardMat));
      // два шеврона на лицевой стороне (к подъезжающему водителю — против хода)
      for (const dz of [-0.55, 0.55]) {
        const c = new THREE.Mesh(chevGeo, chevMat);
        c.rotation.y = -Math.PI / 2; // плоскость XY → плоскость YZ, лицом к −X (навстречу)
        c.position.set(-0.07, 0, dz);
        c.scale.x = side; // стрелка в сторону поворота
        sign.add(c);
      }
      // щит повёрнут лицом к подъезжающему и на 25° к дороге
      const yaw = Math.atan2(-this.tan[i].z, this.tan[i].x) + outer * THREE.MathUtils.degToRad(25);
      sign.rotation.y = yaw;
      sign.position.copy(pos);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.4, 5), boardMat);
      post.position.set(0, -1.2, 0);
      sign.add(post);
      this.group.add(sign);
    };
    for (let i = 0; i < n; i++) {
      const prev = (i - 1 + n) % n;
      if (!this.isTight(i) || this.isTight(prev)) continue;
      // вход в поворот: щиты заранее (дальше для тугих) и далее через поворот
      const level = this.cornerLevel[i] as 1 | 2;
      const side = this.turnSide[(i + 4) % n];
      for (const back of SIGN_BACK_M[level]) {
        const j = (i - Math.round(back / STEP) + n) % n;
        if (!this.isTight(j)) put(j, side, level); // не ставим на чужой предыдущий поворот
      }
      for (let j = i, steps = 0; this.isTight(j) && steps < n; j = (j + 1) % n, steps++) {
        if (steps % 4 === 0) put(j, this.turnSide[j], level);
      }
    }
  }

  /** Асфальт: визуальная лента + trimesh-коллайдер до линии бортов (машина у борта на земле). */
  private buildRoad(world: RAPIER.World): void {
    const n = this.pts.length;
    const hw = this.roadHalfWidth;
    const colW = hw + WALL_GAP + WALL_THICK;
    const vis: number[] = [];
    const col: number[] = [];
    const colors: number[] = [];
    const idx: number[] = [];
    const base = new THREE.Color(this.spec.colors.road);
    const alt = base.clone().multiplyScalar(0.92);
    for (let i = 0; i < n; i++) {
      const p = this.pts[i];
      const r = this.right[i];
      vis.push(p.x - r.x * hw, p.y + 0.02, p.z - r.z * hw, p.x + r.x * hw, p.y + 0.02, p.z + r.z * hw);
      col.push(p.x - r.x * colW, p.y, p.z - r.z * colW, p.x + r.x * colW, p.y, p.z + r.z * colW);
      const c = i % 2 === 0 ? base : alt;
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      const a = i * 2, b = a + 1, c2 = ((i + 1) % n) * 2, d = c2 + 1;
      idx.push(a, b, c2, b, d, c2); // нормаль вверх (как на полигоне)
    }
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(col), new Uint32Array(idx)).setFriction(0.9),
    );
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vis, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const road = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    road.receiveShadow = true;
    this.group.add(road);

    // разметка: пунктир по осевой
    const dashGeo = new THREE.PlaneGeometry(2.5, 0.18).rotateX(-Math.PI / 2);
    const dashes = new THREE.InstancedMesh(dashGeo, new THREE.MeshBasicMaterial({ color: 0xe8e4d0 }), Math.ceil(n / 3));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    let k = 0;
    for (let i = 0; i < n; i += 3) {
      q.setFromAxisAngle(UP, Math.atan2(-this.tan[i].z, this.tan[i].x));
      m.compose(this.pts[i].clone().setY(this.pts[i].y + 0.04), q, new THREE.Vector3(1, 1, 1));
      dashes.setMatrixAt(k++, m);
    }
    dashes.count = k;
    this.group.add(dashes);
  }

  /** Борта по обоим краям: блок от точки i до i+1 на смещённой линии (без перекрытия и «зубьев»). */
  private buildWalls(world: RAPIER.World): void {
    const n = this.pts.length;
    const off = this.roadHalfWidth + WALL_GAP + WALL_THICK / 2;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const inst = new THREE.InstancedMesh(geo, mat, n * 2);
    const colA = new THREE.Color(this.spec.colors.wallA);
    const colB = new THREE.Color(this.spec.colors.wallB);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), mid = new THREE.Vector3();
    const xAxis = new THREE.Vector3(), yAxis = new THREE.Vector3(), zAxis = new THREE.Vector3();
    const basis = new THREE.Matrix4(), m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    let k = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      for (const side of [-1, 1]) {
        a.copy(this.pts[i]).addScaledVector(this.right[i], side * off);
        b.copy(this.pts[j]).addScaledVector(this.right[j], side * off);
        const len = a.distanceTo(b);
        if (len < 0.05) continue;
        xAxis.subVectors(b, a).normalize();
        zAxis.crossVectors(xAxis, UP).normalize();
        yAxis.crossVectors(zAxis, xAxis).normalize();
        basis.makeBasis(xAxis, yAxis, zAxis);
        q.setFromRotationMatrix(basis);
        mid.addVectors(a, b).multiplyScalar(0.5);
        // коллайдер уходит на 0.5 м под дорогу — на перегибах рельефа нет щелей снизу
        const cy = mid.clone().addScaledVector(yAxis, WALL_COLLIDER_HEIGHT / 2 - 0.5);
        world.createCollider(
          RAPIER.ColliderDesc.roundCuboid(len / 2 - WALL_ROUND, WALL_COLLIDER_HEIGHT / 2 - WALL_ROUND, WALL_THICK / 2 - WALL_ROUND, WALL_ROUND)
            .setTranslation(cy.x, cy.y, cy.z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setFriction(0.1)
            .setRestitution(0),
        );
        const vy = mid.clone().addScaledVector(yAxis, WALL_VIS_HEIGHT / 2 - 0.3);
        m.compose(vy, q, new THREE.Vector3(len + 0.3, WALL_VIS_HEIGHT + 0.6, WALL_THICK));
        inst.setMatrixAt(k, m);
        // внешний борт тугого поворота — красно-белая полоса, видна издалека
        const level = this.cornerLevel[i];
        const outer = level > 0 && side === -this.turnSide[i];
        inst.setColorAt(k, outer ? STRIPES[level as 1 | 2][i % 2] : Math.floor(i / 3) % 2 === 0 ? colA : colB);
        k++;
      }
    }
    inst.count = k;
    inst.castShadow = true;
    this.group.add(inst);
  }

  /** Земля под трассой (страховочный коллайдер), «насыпь» от дороги вниз, деревья. */
  private buildGroundAndScenery(world: RAPIER.World): void {
    const n = this.pts.length;
    const minY = Math.min(...this.pts.map((p) => p.y));
    const groundY = minY - 0.6;
    const size = this.radius * 2 + 600;
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(size / 2, 0.5, size / 2).setTranslation(this.center.x, groundY - 0.5, this.center.z).setFriction(0.9),
    );
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: this.spec.colors.grass }),
    );
    grass.position.set(this.center.x, groundY, this.center.z);
    grass.receiveShadow = true;
    this.group.add(grass);

    // Насыпь: от внешнего края борта вниз до земли с откосом — дорога не «висит в воздухе»
    const embW = this.roadHalfWidth + WALL_GAP + WALL_THICK;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = this.pts[i];
      const r = this.right[i];
      const drop = p.y - groundY;
      const slope = embW + drop * 1.6;
      pos.push(
        p.x - r.x * embW, p.y, p.z - r.z * embW,
        p.x - r.x * slope, groundY, p.z - r.z * slope,
        p.x + r.x * embW, p.y, p.z + r.z * embW,
        p.x + r.x * slope, groundY, p.z + r.z * slope,
      );
      const a = i * 4, c = ((i + 1) % n) * 4;
      idx.push(a, c, a + 1, a + 1, c, c + 1); // левая сторона
      idx.push(a + 2, a + 3, c + 2, a + 3, c + 3, c + 2); // правая
    }
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    eg.setIndex(idx);
    eg.computeVertexNormals();
    const emb = new THREE.Mesh(eg, new THREE.MeshLambertMaterial({ color: new THREE.Color(this.spec.colors.grass).multiplyScalar(0.85), side: THREE.DoubleSide }));
    emb.receiveShadow = true;
    this.group.add(emb);

    // Деревья: low-poly конусы, не ближе 14 м к осевой
    const trunk = new THREE.CylinderGeometry(0.25, 0.35, 2, 5).translate(0, 1, 0);
    const crown = new THREE.ConeGeometry(2.2, 6, 6).translate(0, 5, 0);
    const trunks = new THREE.InstancedMesh(trunk, new THREE.MeshLambertMaterial({ color: 0x5a4030 }), this.spec.trees);
    const crowns = new THREE.InstancedMesh(crown, new THREE.MeshLambertMaterial({ color: 0x2f5a2c, flatShading: true }), this.spec.trees);
    const m = new THREE.Matrix4();
    const rnd = mulberry32(this.id.length * 7919);
    let placed = 0;
    for (let tries = 0; tries < this.spec.trees * 6 && placed < this.spec.trees; tries++) {
      const x = this.center.x + (rnd() - 0.5) * size * 0.9;
      const z = this.center.z + (rnd() - 0.5) * size * 0.9;
      if (this.distanceToCenterline(x, z) < this.roadHalfWidth + 14) continue;
      const sc = 0.7 + rnd() * 0.8;
      m.compose(new THREE.Vector3(x, groundY, z), new THREE.Quaternion().setFromAxisAngle(UP, rnd() * 6.28), new THREE.Vector3(sc, sc, sc));
      trunks.setMatrixAt(placed, m);
      crowns.setMatrixAt(placed, m);
      placed++;
    }
    trunks.count = crowns.count = placed;
    crowns.castShadow = true;
    this.group.add(trunks, crowns);
  }

  private buildStartLine(): void {
    const p = this.pts[0];
    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, this.roadHalfWidth * 2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }),
    );
    line.position.set(p.x, p.y + 0.05, p.z);
    line.rotation.y = Math.atan2(-this.tan[0].z, this.tan[0].x);
    this.group.add(line);
  }

  /** Решётка: ряды по 2 машины, первый ряд в 20 м до линии, шаг 10 м. */
  private buildSpawns(): void {
    const lane = Math.min(3.5, this.roadHalfWidth * 0.5);
    for (let k = 0; k < 6; k++) {
      const back = 20 + Math.floor(k / 2) * 10;
      const s = this.sampleAt(1 - back / this.length, k % 2 === 0 ? -lane : lane);
      this.spawns.push({ position: s.position.clone().setY(s.position.y + 1.2), yaw: Math.atan2(-s.tangent.z, s.tangent.x) });
    }
  }

  // ------------------------------------------------------------------ RaceTrack

  private distanceToCenterline(x: number, z: number): number {
    let best = Infinity;
    for (let i = 0; i < this.pts.length; i += 2) {
      const dx = this.pts[i].x - x, dz = this.pts[i].z - z;
      best = Math.min(best, dx * dx + dz * dz);
    }
    return Math.sqrt(best);
  }

  progressAt(pos: THREE.Vector3): number {
    const pts = this.pts;
    const n = pts.length;
    let bestD2 = Infinity;
    let bestS = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const abx = b.x - a.x, abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      if (len2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((pos.x - a.x) * abx + (pos.z - a.z) * abz) / len2));
      const px = a.x + abx * t - pos.x, pz = a.z + abz * t - pos.z;
      const d2 = px * px + pz * pz;
      if (d2 < bestD2) {
        bestD2 = d2;
        const segLen = (this.cumulative[(i + 1) % n] || this.length) - this.cumulative[i];
        bestS = this.cumulative[i] + segLen * t;
      }
    }
    const rel = bestS / this.length;
    return rel - Math.floor(rel);
  }

  sampleAt(progress: number, offset = 0, out?: TrackSample): TrackSample {
    const res = out ?? { position: new THREE.Vector3(), tangent: new THREE.Vector3() };
    const s = (progress - Math.floor(progress)) * this.length;
    const cum = this.cumulative;
    const n = cum.length;
    // бинарный поиск сегмента
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= s) lo = mid; else hi = mid - 1;
    }
    const i = lo;
    const j = (i + 1) % n;
    const segLen = (j === 0 ? this.length : cum[j]) - cum[i];
    const t = segLen > 0 ? Math.min(1, (s - cum[i]) / segLen) : 0;
    res.position.lerpVectors(this.pts[i], this.pts[j], t);
    res.tangent.lerpVectors(this.tan[i], this.tan[j], t).normalize();
    res.position.x += -res.tangent.z * offset;
    res.position.z += res.tangent.x * offset;
    return res;
  }

  /** Диагностика для симуляции: минимальный радиус и минимальный зазор между участками. */
  geometryReport(): { minRadius: number; minRadiusAt: number; minGap: number; minGapAt: [number, number] } {
    const n = this.pts.length;
    let minR = Infinity, minRAt = 0;
    for (let i = 0; i < n; i++) {
      const a = this.tan[(i - 2 + n) % n], b = this.tan[(i + 2) % n];
      const ang = Math.acos(Math.max(-1, Math.min(1, a.dot(b))));
      if (ang > 1e-4) {
        const r = (4 * STEP) / ang;
        if (r < minR) { minR = r; minRAt = this.cumulative[i] / this.length; }
      }
    }
    let minGap = Infinity, gapAt: [number, number] = [0, 0];
    const skip = Math.ceil(60 / STEP); // соседние точки по дороге не считаем
    for (let i = 0; i < n; i += 2) {
      for (let j = i + skip; j < n; j += 2) {
        if (n - (j - i) < skip) continue;
        const d = Math.hypot(this.pts[i].x - this.pts[j].x, this.pts[i].z - this.pts[j].z);
        if (d < minGap) { minGap = d; gapAt = [this.cumulative[i] / this.length, this.cumulative[j] / this.length]; }
      }
    }
    return { minRadius: minR, minRadiusAt: minRAt, minGap, minGapAt: gapAt };
  }
}

/** Детерминированный ГПСЧ — деревья на тех же местах при каждом запуске. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
