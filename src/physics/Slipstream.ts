import * as THREE from 'three';
import type { Car } from './Car';

const MIN_SPEED = 15; // м/с (54 км/ч): на малой скорости аэродинамики нет
// Расстояния между центрами машин (длина машины ~4.2 м). По журналу: при максимуме на 3 м
// слипстрим «засасывал» в корму — игрок 5 с ехал в метре от бампера и въехал в соперника.
const TOO_CLOSE = 5; // м — ближе (бамперы почти касаются) эффекта нет, не тянет в машину
const NEAR = 7; // м — максимум (≈ 3 м между бамперами)
const FAR = 35; // м — дальше разрежения нет
const LATERAL = 2.5; // м — допуск вбок от оси машины
const SMOOTH = 0.08; // сглаживание за шаг: эффект нарастает/спадает за ~0.1 с

const inv = new THREE.Quaternion();
const rel = new THREE.Vector3();

/**
 * Слипстрим: за машиной впереди воздух разрежён — сопротивление ниже (Car.draft → DRAFT_MAX).
 * Сила: 0 ближе 5 м → 1 на 7 м → 0 на 35 м (между центрами), только если впереди машина на твоей линии (±2.5 м)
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
        if (rel.x < TOO_CLOSE || rel.x > FAR || Math.abs(rel.z) > LATERAL) continue;
        best = Math.max(best, rel.x < NEAR ? (rel.x - TOO_CLOSE) / (NEAR - TOO_CLOSE) : 1 - (rel.x - NEAR) / (FAR - NEAR));
      }
    }
    a.draft += (best - a.draft) * SMOOTH;
    if (a.draft < 0.01) a.draft = 0;
  }
}
