import * as THREE from 'three';

/**
 * Заглушка-менеджер звука на Web Audio API.
 *
 * Правило CLAUDE.md №3: НЕ создаём отдельного слушателя на каждого игрока и не суммируем.
 * Для каждого источника затухание и панорама считаются ОДИН раз — относительно ближайшей
 * из активных камер. Цепочка источника: генератор → фильтр → gain(громкость) →
 * gain(дистанция) → StereoPanner → master → компрессор → выход.
 */
export interface SpatialSource {
  readonly id: number;
  position: THREE.Vector3;
  /** Внутренняя громкость источника 0..1 (до пространственного затухания). */
  volume: number;
  /** Для отладки: индекс камеры, относительно которой считался звук в последнем кадре. */
  nearestListener: number;
  distance: number;
}

export interface EngineSource extends SpatialSource {
  /** running = false — двигатель заглох, источник замолкает. */
  setRpm(rpm: number, throttle: number, running?: boolean): void;
}

interface Nodes {
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  filter: BiquadFilterNode;
  volumeGain: GainNode;
  distanceGain: GainNode;
  panner: StereoPannerNode;
}

const REF_DISTANCE = 6;
const ROLLOFF = 1.2;
const MAX_DISTANCE = 220;

class EngineSourceImpl implements EngineSource {
  position = new THREE.Vector3();
  volume = 0.5;
  nearestListener = 0;
  distance = 0;
  rpm = 900;
  throttle = 0;
  nodes: Nodes | null = null;
  constructor(readonly id: number) {}

  setRpm(rpm: number, throttle: number, running = true): void {
    this.rpm = Math.max(rpm, 300); // частота генератора не должна падать в 0
    this.throttle = throttle;
    this.volume = running ? 0.25 + 0.35 * throttle : 0;
  }
}

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly sources: EngineSourceImpl[] = [];
  private nextId = 1;
  muted = false;
  private readonly right = new THREE.Vector3();
  private readonly toSrc = new THREE.Vector3();

  constructor() {
    // Браузеры разрешают AudioContext только после жеста пользователя (геймпад не считается).
    const unlock = (): void => {
      this.ensureContext();
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('pointerdown', unlock);
    };
    window.addEventListener('keydown', unlock);
    window.addEventListener('pointerdown', unlock);
  }

  get state(): string {
    return this.ctx ? this.ctx.state : 'locked';
  }

  private ensureContext(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    this.ctx = new AudioContext();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.ratio.value = 6;
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(comp).connect(this.ctx.destination);
    for (const s of this.sources) this.buildNodes(s);
    console.info('[Audio] AudioContext запущен');
  }

  private buildNodes(s: EngineSourceImpl): void {
    const ctx = this.ctx!;
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    const oscB = ctx.createOscillator();
    oscB.type = 'square';
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    const volumeGain = ctx.createGain();
    volumeGain.gain.value = 0;
    const distanceGain = ctx.createGain();
    distanceGain.gain.value = 0;
    const panner = ctx.createStereoPanner();
    const bMix = ctx.createGain();
    bMix.gain.value = 0.4;
    oscA.connect(filter);
    oscB.connect(bMix).connect(filter);
    filter.connect(volumeGain).connect(distanceGain).connect(panner).connect(this.master!);
    oscA.start();
    oscB.start();
    s.nodes = { oscA, oscB, filter, volumeGain, distanceGain, panner };
  }

  createEngineSource(): EngineSource {
    const s = new EngineSourceImpl(this.nextId++);
    this.sources.push(s);
    if (this.ctx) this.buildNodes(s);
    return s;
  }

  /** Остановить и удалить источник (когда машина покидает заезд). */
  removeSource(src: EngineSource): void {
    const i = this.sources.findIndex((s) => s.id === src.id);
    if (i < 0) return;
    const n = this.sources[i].nodes;
    if (n) {
      n.oscA.stop();
      n.oscB.stop();
      n.panner.disconnect();
    }
    this.sources.splice(i, 1);
  }

  toggleMute(): void {
    this.muted = !this.muted;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.05);
  }

  /** Раз за кадр: пространственный расчёт относительно ближайшей активной камеры. */
  update(listeners: readonly THREE.Camera[]): void {
    for (const s of this.sources) {
      // 1) ближайший слушатель
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < listeners.length; i++) {
        const d = listeners[i].position.distanceTo(s.position);
        if (d < bestD) { bestD = d; best = i; }
      }
      s.nearestListener = best;
      s.distance = bestD;
      if (!this.ctx || !s.nodes || listeners.length === 0) continue;

      // 2) затухание (inverse distance) — считается один раз
      const cam = listeners[best];
      const d = Math.min(bestD, MAX_DISTANCE);
      let att = REF_DISTANCE / (REF_DISTANCE + ROLLOFF * Math.max(0, d - REF_DISTANCE));
      if (bestD >= MAX_DISTANCE) att = 0;

      // 3) панорама: проекция направления на «право» этой камеры
      this.right.set(1, 0, 0).applyQuaternion(cam.quaternion);
      this.toSrc.subVectors(s.position, cam.position);
      const len = this.toSrc.length();
      const pan = len > 0.001 ? THREE.MathUtils.clamp(this.toSrc.dot(this.right) / len, -1, 1) * 0.8 : 0;

      const t = this.ctx.currentTime;
      const n = s.nodes;
      const baseFreq = (s.rpm / 60) * 2; // 4 цилиндра: 2 вспышки за оборот
      n.oscA.frequency.setTargetAtTime(baseFreq, t, 0.03);
      n.oscB.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.03);
      n.filter.frequency.setTargetAtTime(500 + s.throttle * 1800 + s.rpm * 0.1, t, 0.05);
      n.volumeGain.gain.setTargetAtTime(s.volume * 0.3, t, 0.05);
      n.distanceGain.gain.setTargetAtTime(att, t, 0.05);
      n.panner.pan.setTargetAtTime(pan, t, 0.05);
    }
  }
}
