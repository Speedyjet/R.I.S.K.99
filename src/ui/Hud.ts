import './hud.css';
import type { Car } from '../physics/Car';
import type { PadStatus } from '../input/InputManager';
import type { SplitScreen } from '../render/SplitScreen';

/** Минимальный отладочный HUD — HTML-оверлей поверх canvas. */
interface PanelEls {
  root: HTMLDivElement;
  speed: HTMLSpanElement;
  gear: HTMLSpanElement;
  rpm: HTMLSpanElement;
  rpmBar: HTMLDivElement;
  hp: HTMLSpanElement;
  hpBar: HTMLDivElement;
  effects: HTMLDivElement;
}

export interface HudCallbacks {
  onToggleSplit(): void;
  onToggleOrientation(): void;
}

export class Hud {
  private readonly root: HTMLDivElement;
  private readonly pads: [HTMLSpanElement, HTMLSpanElement];
  private readonly modeBtn: HTMLButtonElement;
  private readonly fpsEl: HTMLSpanElement;
  private readonly audioEl: HTMLSpanElement;
  private readonly panels: PanelEls[] = [];
  private lastText = new WeakMap<HTMLElement, string>();

  private readonly helpEl: HTMLSpanElement;

  constructor(parent: HTMLElement, cb: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'hud-root';
    parent.appendChild(this.root);

    const bar = document.createElement('div');
    bar.className = 'hud-topbar';
    bar.innerHTML = `
      <span class="hud-pad" data-p="0">P1 pad: —</span>
      <span class="hud-pad" data-p="1">P2 pad: —</span>
      <button class="hud-btn" data-a="split">1P / 2P [F2]</button>
      <button class="hud-btn secondary" data-a="orient">⇋ [F3]</button>
      <span data-f="fps">— fps</span>
      <span data-f="audio">audio: locked</span>
      <span class="hud-help">R/Y — на колёса · Space — ручник · M — звук · F5 — ремонт</span>`;
    this.root.appendChild(bar);
    this.pads = [bar.querySelector('[data-p="0"]')!, bar.querySelector('[data-p="1"]')!];
    this.modeBtn = bar.querySelector('[data-a="split"]')!;
    this.fpsEl = bar.querySelector('[data-f="fps"]')!;
    this.audioEl = bar.querySelector('[data-f="audio"]')!;
    this.helpEl = bar.querySelector('.hud-help')!;
    this.modeBtn.addEventListener('click', (e) => {
      cb.onToggleSplit();
      (e.currentTarget as HTMLButtonElement).blur(); // чтобы Space не «нажимал» кнопку
    });
    bar.querySelector<HTMLButtonElement>('[data-a="orient"]')!.addEventListener('click', (e) => {
      cb.onToggleOrientation();
      (e.currentTarget as HTMLButtonElement).blur();
    });
    this.setVisible(false);
  }

  /** Показать/скрыть HUD (в меню гаража скрыт). */
  setVisible(v: boolean): void {
    this.root.style.display = v ? 'block' : 'none';
  }

  setHelp(text: string): void {
    this.setText(this.helpEl, text);
  }

  /** Пересоздать панели игроков под машины нового заезда. */
  setCars(cars: Car[]): void {
    for (const p of this.panels) p.root.remove();
    this.panels.length = 0;
    cars.forEach((car, i) => {
      const root = document.createElement('div');
      root.className = `hud-panel p${i + 1}`;
      root.innerHTML = `
        <div class="name">P${i + 1} · ${car.spec.brand} ${car.spec.model} (${car.spec.drivetrain})</div>
        <div><span class="speed" data-f="speed">0</span> <small>км/ч</small></div>
        <div class="row"><span>Передача <b data-f="gear">1</b> ·</span><span data-f="rpm">0 об/мин</span></div>
        <div class="hud-bar rpm"><div data-f="rpmBar"></div></div>
        <div class="row"><span>Корпус</span><span data-f="hp">100%</span></div>
        <div class="hud-bar hp"><div data-f="hpBar"></div></div>
        <div class="effects" data-f="effects"></div>`;
      this.root.appendChild(root);
      this.panels.push({
        root,
        speed: root.querySelector('[data-f="speed"]')!,
        gear: root.querySelector('[data-f="gear"]')!,
        rpm: root.querySelector('[data-f="rpm"]')!,
        rpmBar: root.querySelector('[data-f="rpmBar"]')!,
        hp: root.querySelector('[data-f="hp"]')!,
        hpBar: root.querySelector('[data-f="hpBar"]')!,
        effects: root.querySelector('[data-f="effects"]')!,
      });
    });
  }

  /** Обновляем textContent только при изменении — меньше работы для DOM. */
  private setText(el: HTMLElement, text: string): void {
    if (this.lastText.get(el) !== text) {
      el.textContent = text;
      this.lastText.set(el, text);
    }
  }

  update(cars: Car[], split: SplitScreen, pads: readonly PadStatus[], fps: number, audioState: string): void {
    pads.forEach((p, i) => {
      this.setText(this.pads[i], `P${i + 1} pad: ${p.connected ? 'ON' : '—'}`);
      this.pads[i].classList.toggle('on', p.connected);
      this.pads[i].title = p.id;
    });
    this.setText(this.modeBtn, `${split.mode === '1P' ? '1P' : split.mode} [F2]`);
    this.setText(this.fpsEl, `${fps} fps`);
    this.setText(this.audioEl, `audio: ${audioState}`);

    const H = window.innerHeight;
    cars.forEach((car, i) => {
      const panel = this.panels[i];
      if (!panel) return;
      const visible = i < split.activeCount;
      panel.root.style.display = visible ? 'block' : 'none';
      if (!visible) return;
      const r = split.getRect(i);
      // getRect считает y снизу (WebGL), CSS — сверху. Панель — в левом нижнем углу своего вьюпорта.
      panel.root.style.left = `${r.x + 12}px`;
      panel.root.style.top = `${H - r.y - 140}px`;

      this.setText(panel.speed, Math.round(Math.abs(car.speedMs) * 3.6).toString());
      this.setText(panel.gear, car.gear === -1 ? 'R' : car.gear.toString());
      this.setText(panel.rpm, `${Math.round(car.rpm / 50) * 50} об/мин`);
      panel.rpmBar.style.width = `${(car.rpm / car.spec.redlineRpm) * 100}%`;
      const hp = car.damage.health;
      this.setText(panel.hp, `${Math.round(hp)}%`);
      panel.hpBar.style.width = `${hp}%`;
      panel.hpBar.style.background = hp > 60 ? '#39c26b' : hp > 30 ? '#e0b030' : '#e04030';
      const d = car.damage;
      const effects = d.wrecked
        ? 'РАЗБИТА · двигатель заглох · F5 — ремонт'
        : hp < 100
          ? `мощность ${Math.round(d.engineFactor * 100)}% · Vmax ${Math.round(car.spec.topSpeedKmh * d.topSpeedFactor)} км/ч`
          : '';
      const draftText = car.draft > 0.15 ? `◂◂ слипстрим ${Math.round(car.draft * 100)}%` : '';
      this.setText(panel.effects, [draftText, effects].filter(Boolean).join(' · '));
      panel.effects.classList.toggle('wrecked', d.wrecked);
    });
  }
}
