import * as THREE from 'three';

/**
 * Сплит-скрин через scissor + viewport (CLAUDE.md, правило 2).
 * '1P'  — одна камера на весь экран;
 * '2P-H' — экран разрезан горизонтально (P1 сверху, P2 снизу);
 * '2P-V' — экран разрезан вертикально (P1 слева, P2 справа).
 */
export type SplitMode = '1P' | '2P-H' | '2P-V';

export interface ViewportRect {
  x: number; // CSS-пиксели от левого края
  y: number; // CSS-пиксели от НИЖНЕГО края (как в WebGL)
  w: number;
  h: number;
}

export class SplitScreen {
  mode: SplitMode = '1P';
  /** Последняя 2P-ориентация, чтобы 1P↔2P возвращал её. */
  private twoPlayerMode: Exclude<SplitMode, '1P'> = '2P-H';

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    readonly cameras: [THREE.PerspectiveCamera, THREE.PerspectiveCamera],
  ) {
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  get activeCount(): 1 | 2 {
    return this.mode === '1P' ? 1 : 2;
  }

  get activeCameras(): THREE.PerspectiveCamera[] {
    return this.cameras.slice(0, this.activeCount);
  }

  /** Принудительно один экран (заезд с одной машиной, меню). */
  setSinglePlayer(): void {
    if (this.mode === '1P') return;
    this.mode = '1P';
    this.resize();
  }

  toggleTwoPlayer(): void {
    this.mode = this.mode === '1P' ? this.twoPlayerMode : '1P';
    this.resize();
    console.info(`[Split] режим: ${this.mode}`);
  }

  toggleOrientation(): void {
    this.twoPlayerMode = this.twoPlayerMode === '2P-H' ? '2P-V' : '2P-H';
    if (this.mode !== '1P') this.mode = this.twoPlayerMode;
    this.resize();
    console.info(`[Split] ориентация 2P: ${this.twoPlayerMode}`);
  }

  /** Прямоугольник вьюпорта игрока в CSS-пикселях. */
  getRect(player: number): ViewportRect {
    const W = window.innerWidth;
    const H = window.innerHeight;
    switch (this.mode) {
      case '1P':
        return { x: 0, y: 0, w: W, h: H };
      case '2P-H': {
        const h = Math.floor(H / 2);
        return player === 0 ? { x: 0, y: H - h, w: W, h } : { x: 0, y: 0, w: W, h: H - h };
      }
      case '2P-V': {
        const w = Math.floor(W / 2);
        return player === 0 ? { x: 0, y: 0, w, h: H } : { x: w, y: 0, w: W - w, h: H };
      }
    }
  }

  resize(): void {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    for (let i = 0; i < this.activeCount; i++) {
      const r = this.getRect(i);
      const cam = this.cameras[i];
      cam.aspect = r.w / Math.max(1, r.h);
      cam.updateProjectionMatrix();
    }
  }

  render(scene: THREE.Scene): void {
    const r = this.renderer;
    r.setScissorTest(true);
    for (let i = 0; i < this.activeCount; i++) {
      const v = this.getRect(i);
      r.setViewport(v.x, v.y, v.w, v.h);
      r.setScissor(v.x, v.y, v.w, v.h);
      r.render(scene, this.cameras[i]);
    }
    r.setScissorTest(false);
  }
}
