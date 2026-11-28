import * as THREE from 'three';
import type { Car } from './Car';

const MIN_SPEED = 15; // м/с (54 км/ч): на малой скорости аэродинамики нет
const NEAR = 3; // м — вплотную
const FAR = 30; // м — дальше разрежения нет
const LATERAL = 2.5; // м — допуск вбок от оси машины
const SMOOTH = 0.08; // сглаживание за шаг: эффект нарастает/спадает за ~0.1 с

const inv = new THREE.Quaternion();
const rel = new THREE.Vector3();

/**
 * Слипстрим: за машиной впереди воздух разрежён — сопротивление ниже (Car.draft → DRAFT_MAX).
 * Сила: 1 вплотную (3 м) → 0 на 30 м, только если впереди машина на твоей линии (±2.5 м)
 * и обе едут быстрее 54 км/ч. Вызывать раз за физический шаг до preStep.
 */
export function updateSlipstream(cars: readonly Car[]): void {
  for (const a of cars) {
    let best = 0;
    if (a.speedMs > MIN_SPEED) {
      inv.copy(a.currRot).invert();
      for (const b of cars) {
        if (b === a || b.speedMs < MIN_SPEED) continue;
        rel.subVectors(b.currPos, a.currPos).applyQuaternion(inv); // +X вперёд, +Z вправо
        if (rel.x < NEAR || rel.x > FAR || Math.abs(rel.z) > LATERAL) continue;
        best = Math.max(best, 1 - (rel.x - NEAR) / (FAR - NEAR));
      }
    }
    a.draft += (best - a.draft) * SMOOTH;
    if (a.draft < 0.01) a.draft = 0;
  }
}
