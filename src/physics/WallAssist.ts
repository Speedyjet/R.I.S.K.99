import * as THREE from 'three';
import type { Car } from './Car';
import type { RaceTrack } from '../track/RaceTrack';

/**
 * Аркадное «скольжение по борту» (как в гонках конца 90-х): при касании борта машину
 * не разворачивает поперёк дороги — гасим рыскание к стене и мягко доворачиваем
 * вдоль борта, скорость «в стену» убираем, вдоль стены — сохраняем (минус трение).
 * Вызывать после car.postStep(): урон считается только по удару физики, а не по нашей поправке.
 */
const CONTACT_MARGIN = 0.1; // м: запас на неточность оценки габарита
const YAW_DAMP = 0.88; // множитель угловой скорости рыскания за шаг 1/120
const ALIGN_RATE = 5; // рад/с на рад: доворот носа вдоль борта
const SCRAPE = 0.999; // потеря скорости вдоль борта за шаг 1/120 (≈ −11 %/с — «трение» о стену)

const tmpS = { position: new THREE.Vector3(), tangent: new THREE.Vector3() };
const fwd = new THREE.Vector3();
const q = new THREE.Quaternion();
const pos = new THREE.Vector3();

/** @returns true, если машина касается борта */
export function applyWallAssist(car: Car, track: RaceTrack, dt: number): boolean {
  const wall = track.wallDistance;
  if (wall === undefined) return false;
  const tr = car.body.translation();
  pos.set(tr.x, tr.y, tr.z);
  const s = track.sampleAt(track.progressAt(pos), 0, tmpS);
  const t = s.tangent;
  // вправо от направления трассы: (−tz, 0, tx)
  const lat = (pos.x - s.position.x) * -t.z + (pos.z - s.position.z) * t.x;
  const side = Math.sign(lat) || 1;
  const r = car.body.rotation();
  q.set(r.x, r.y, r.z, r.w);
  fwd.set(1, 0, 0).applyQuaternion(q).setY(0).normalize();
  // угол между носом и трассой (знак: + = нос смотрит вправо)
  const along = fwd.x * t.x + fwd.z * t.z;
  const across = fwd.x * -t.z + fwd.z * t.x;
  const [hx, , hz] = car.spec.chassisHalfExtents;
  const reach = Math.abs(lat) + Math.abs(along) * hz + Math.abs(across) * hx;
  if (reach < wall - CONTACT_MARGIN) return false;

  // --- рыскание: не даём крутиться, доворачиваем нос вдоль борта (в сторону движения) ---
  const lv = car.body.linvel();
  const vAlong = lv.x * t.x + lv.z * t.z;
  const dir = vAlong >= 0 ? 1 : -1; // едем по трассе или задом
  const relYaw = Math.atan2(across * dir, along * dir); // + = нос повернут вправо от направления движения
  // только если нос смотрит в борт: отворачивающего от стены игрока не трогаем
  if (relYaw * side * dir > 0) {
    const av = car.body.angvel();
    // ω_y > 0 поворачивает нос влево, поэтому «нос вправо» исправляется положительной ω
    const target = relYaw * ALIGN_RATE;
    const k = Math.pow(YAW_DAMP, dt * 120);
    car.body.setAngvel({ x: av.x, y: av.y * k + target * (1 - k), z: av.z }, true);
  }

  // --- скорость: убираем составляющую «в стену», вдоль — с небольшим трением ---
  const nx = -t.z * side, nz = t.x * side; // наружу, к борту
  const vn = lv.x * nx + lv.z * nz;
  let vx = lv.x, vz = lv.z;
  if (vn > 0) {
    vx -= vn * nx;
    vz -= vn * nz;
    // погашенная скорость «в стену» и есть удар: 8° на 190 км/ч ≈ 7 м/с → ~10 %, 30° → максимум
    car.damage.addImpact(vn);
  }
  const f = Math.pow(SCRAPE, dt * 120);
  car.body.setLinvel({ x: vx * f, y: lv.y, z: vz * f }, true);
  car.syncVelocity();
  return true;
}
