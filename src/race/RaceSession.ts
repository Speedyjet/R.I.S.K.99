import type * as THREE from 'three';

/** Источник прогресса по кругу (реализует TestTrack). */
export interface LapTrack {
  progressAt(pos: THREE.Vector3): number;
}

export interface RacerState {
  /** Полностью пройденные круги. */
  lap: number;
  /** Прогресс внутри круга 0..1 (до первого пересечения старта — 0). */
  progress: number;
  /** lap + progress — для сравнения с эталоном. */
  totalProgress: number;
  finished: boolean;
  finishTime: number | null;
  /** Времена кругов (с). */
  lapTimes: number[];
  started: boolean;
  passedHalf: boolean;
  lastRaw: number;
  lapStartTime: number;
}

export type RacePhase = 'countdown' | 'racing' | 'finished';

/**
 * Круги и время по линии старта. Круг засчитывается, только если с прошлого пересечения
 * машина проехала середину круга — так не обмануть разворотом на линии.
 * Машины стартуют позади линии: первое пересечение лишь запускает отсчёт круга.
 */
export class RaceSession {
  phase: RacePhase = 'countdown';
  countdown: number;
  elapsed = 0;
  readonly racers: RacerState[];

  constructor(
    private readonly track: LapTrack,
    racerCount: number,
    readonly laps: number,
    countdownSeconds = 3,
  ) {
    this.countdown = countdownSeconds;
    this.racers = Array.from({ length: racerCount }, () => ({
      lap: 0, progress: 0, totalProgress: 0, finished: false, finishTime: null,
      lapTimes: [], started: false, passedHalf: false, lastRaw: -1, lapStartTime: 0,
    }));
  }

  get racing(): boolean {
    return this.phase === 'racing';
  }

  /** Вызывать каждый физический шаг. */
  update(dt: number, positions: readonly THREE.Vector3[]): void {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.phase = 'racing';
        this.countdown = 0;
        console.info('[Race] старт!');
      }
      for (let i = 0; i < this.racers.length; i++) this.racers[i].lastRaw = this.track.progressAt(positions[i]);
      return;
    }
    if (this.phase !== 'racing') return;
    this.elapsed += dt;

    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      if (r.finished) continue;
      const raw = this.track.progressAt(positions[i]);
      const prev = r.lastRaw;
      r.lastRaw = raw;
      if (raw > 0.4 && raw < 0.6) r.passedHalf = true;

      const crossedForward = prev > 0.75 && raw < 0.25;
      const crossedBackward = prev < 0.25 && prev >= 0 && raw > 0.75;
      if (crossedForward) {
        if (!r.started) {
          r.started = true;
          r.lapStartTime = this.elapsed;
        } else if (r.passedHalf) {
          r.lap++;
          r.lapTimes.push(this.elapsed - r.lapStartTime);
          r.lapStartTime = this.elapsed;
          console.info(`[Race] игрок ${i + 1}: круг ${r.lap}/${this.laps} — ${r.lapTimes[r.lapTimes.length - 1].toFixed(2)} с`);
          if (r.lap >= this.laps) {
            r.finished = true;
            r.finishTime = this.elapsed;
            console.info(`[Race] игрок ${i + 1} финишировал: ${this.elapsed.toFixed(2)} с`);
          }
        }
        r.passedHalf = false;
      } else if (crossedBackward) {
        r.passedHalf = false;
      }

      r.progress = r.started ? raw : 0;
      r.totalProgress = r.finished ? this.laps : r.lap + r.progress;
    }

    if (this.racers.every((r) => r.finished)) this.phase = 'finished';
  }

  /** Индексы участников по текущим местам: финишировавшие по времени, затем по пройденной дистанции. */
  order(): number[] {
    return this.racers
      .map((r, i) => ({ r, i }))
      .sort((a, b) => {
        if (a.r.finished && b.r.finished) return a.r.finishTime! - b.r.finishTime!;
        if (a.r.finished !== b.r.finished) return a.r.finished ? -1 : 1;
        return b.r.totalProgress - a.r.totalProgress;
      })
      .map((x) => x.i);
  }

  /** Место участника (1 = первый). */
  placeOf(racer: number): number {
    return this.order().indexOf(racer) + 1;
  }

  /**
   * Время участника: финишное или расчётное по его среднему темпу
   * (когда игрок уже финишировал, а соперник ещё на трассе).
   */
  projectedTime(racer: number): number | null {
    const r = this.racers[racer];
    if (r.finished) return r.finishTime;
    if (r.totalProgress < 0.05 || this.elapsed <= 0) return null;
    return Math.round((this.elapsed * this.laps / r.totalProgress) * 100) / 100;
  }
}
