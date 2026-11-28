/**
 * Игровой цикл: requestAnimationFrame для рендера + аккумулятор фиксированного
 * физического шага (CLAUDE.md, правило 1). Физика не зависит от частоты кадров.
 */
export interface LoopCallbacks {
  /** Вызывается 0..N раз за кадр ровно с fixedDt. */
  fixedUpdate(fixedDt: number): void;
  /** Вызывается раз за кадр. alpha ∈ [0,1) — доля до следующего физ. шага (для интерполяции). */
  render(frameDt: number, alpha: number): void;
}

export class GameLoop {
  readonly fixedDt: number;
  private accumulator = 0;
  private lastTime = 0;
  private rafId = 0;
  private running = false;
  /** Защита от «спирали смерти» после сворачивания вкладки. */
  private readonly maxFrameDt = 0.25;
  private readonly maxStepsPerFrame = 8;

  fps = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;

  constructor(private readonly cb: LoopCallbacks, hz = 120) {
    this.fixedDt = 1 / hz;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    let frameDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (frameDt > this.maxFrameDt) frameDt = this.maxFrameDt;

    this.accumulator += frameDt;
    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxStepsPerFrame) {
      this.cb.fixedUpdate(this.fixedDt);
      this.accumulator -= this.fixedDt;
      steps++;
    }
    if (steps === this.maxStepsPerFrame) this.accumulator = 0;

    this.cb.render(frameDt, this.accumulator / this.fixedDt);

    this.fpsAccum += frameDt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    this.rafId = requestAnimationFrame(this.tick);
  };
}
