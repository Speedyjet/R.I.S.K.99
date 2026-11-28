import type { CarControls } from '../physics/Car';

/**
 * Менеджер ввода: клавиатура + до 2 геймпадов (Gamepad API).
 *
 * Клавиатура:
 *   P1: WASD, Space — ручник, R — сброс на колёса. В режиме 1P стрелки тоже управляют P1.
 *   P2: стрелки, Right Ctrl / Numpad0 — ручник, Backspace — сброс.
 *   F2 или Tab — переключить 1P / 2P, F3 — ориентация сплита (горизонт./вертик.), M — звук,
 *   F5 — отладочный ремонт (только в тест-драйве), Esc — выйти из тест-драйва в гараж.
 *
 * Геймпад (только mapping === "standard"):
 *   левый стик X — руль, RT — газ, LT — тормоз/задний ход, A или RB — ручник,
 *   Y — сброс, Back/View — 1P/2P.
 * Геймпады назначаются на P1, затем P2 в порядке первого нажатия кнопки
 * (Chromium отдаёт геймпад странице только после нажатия; лимит Chromium — 4 устройства).
 */
export type PlayerIndex = 0 | 1;

export interface InputActions {
  reset: [boolean, boolean];
  toggleSplit: boolean;
  toggleOrientation: boolean;
  toggleMute: boolean;
  repair: boolean;
  /** Esc — выйти из тест-драйва в гараж. */
  back: boolean;
}

export interface PadStatus {
  connected: boolean;
  id: string;
  standard: boolean;
}

const DEADZONE = 0.12;
const MAX_PADS = 4; // лимит Chromium

// Индексы кнопок стандартной раскладки (https://w3c.github.io/gamepad/#remapping)
const BTN_A = 0;
const BTN_Y = 3;
const BTN_RB = 5;
const BTN_LT = 6;
const BTN_RT = 7;
const BTN_BACK = 8;

interface HapticActuatorLike {
  playEffect(type: 'dual-rumble', params: {
    duration: number;
    startDelay?: number;
    strongMagnitude?: number;
    weakMagnitude?: number;
  }): Promise<unknown>;
}

function applyDeadzone(v: number): number {
  const a = Math.abs(v);
  if (a < DEADZONE) return 0;
  return Math.sign(v) * Math.min(1, (a - DEADZONE) / (1 - DEADZONE));
}

export class InputManager {
  private readonly keys = new Set<string>();
  /** gamepad.index → игрок */
  private readonly padToPlayer = new Map<number, PlayerIndex>();
  private readonly prevButtons = new Map<number, boolean[]>();
  private readonly pending: InputActions = this.emptyActions();
  private warnedNonStandard = new Set<number>();
  readonly padStatus: [PadStatus, PadStatus] = [
    { connected: false, id: '', standard: false },
    { connected: false, id: '', standard: false },
  ];

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('gamepadconnected', (e) => {
      console.info(`[Input] gamepadconnected #${e.gamepad.index}: "${e.gamepad.id}", mapping="${e.gamepad.mapping}"`);
    });
    window.addEventListener('gamepaddisconnected', (e) => {
      const p = this.padToPlayer.get(e.gamepad.index);
      this.padToPlayer.delete(e.gamepad.index);
      this.prevButtons.delete(e.gamepad.index);
      console.info(`[Input] gamepaddisconnected #${e.gamepad.index}` + (p !== undefined ? ` (был P${p + 1})` : ''));
    });
  }

  private emptyActions(): InputActions {
    return { reset: [false, false], toggleSplit: false, toggleOrientation: false, toggleMute: false, repair: false, back: false };
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'F2', 'F3', 'F5', 'Backspace'].includes(e.code)) {
      e.preventDefault();
    }
    if (!e.repeat) {
      switch (e.code) {
        case 'KeyR': this.pending.reset[0] = true; break;
        case 'Backspace': this.pending.reset[1] = true; break;
        case 'F2':
        case 'Tab': this.pending.toggleSplit = true; break;
        case 'F3': this.pending.toggleOrientation = true; break;
        case 'KeyM': this.pending.toggleMute = true; break;
        case 'Escape': this.pending.back = true; break;
        case 'F5': this.pending.repair = true; break; // F5 перехвачен: страница не перезагружается
      }
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  /** Опрос геймпадов — вызывать раз за кадр. */
  pollGamepads(): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    this.padStatus[0].connected = false;
    this.padStatus[1].connected = false;

    for (let i = 0; i < Math.min(pads.length, MAX_PADS); i++) {
      const pad = pads[i];
      if (!pad || !pad.connected) continue;

      if (pad.mapping !== 'standard') {
        if (!this.warnedNonStandard.has(pad.index)) {
          console.warn(`[Input] геймпад #${pad.index} "${pad.id}" без standard mapping — пропущен`);
          this.warnedNonStandard.add(pad.index);
        }
        continue;
      }

      const pressedNow = pad.buttons.map((b) => b.pressed);
      const prev = this.prevButtons.get(pad.index) ?? pressedNow.map(() => false);
      const justPressed = (b: number): boolean => !!pressedNow[b] && !prev[b];
      this.prevButtons.set(pad.index, pressedNow);

      // Назначение на свободный слот при первом нажатии любой кнопки
      if (!this.padToPlayer.has(pad.index) && pressedNow.some(Boolean)) {
        const taken = new Set(this.padToPlayer.values());
        const free = ([0, 1] as PlayerIndex[]).find((p) => !taken.has(p));
        if (free !== undefined) {
          this.padToPlayer.set(pad.index, free);
          console.info(`[Input] геймпад #${pad.index} назначен на P${free + 1}`);
          this.rumble(free, 0.4, 120);
          continue; // нажатие, назначившее геймпад, не считаем действием
        }
      }

      const player = this.padToPlayer.get(pad.index);
      if (player === undefined) continue;
      this.padStatus[player] = { connected: true, id: pad.id, standard: true };

      if (justPressed(BTN_Y)) this.pending.reset[player] = true;
      if (justPressed(BTN_BACK)) this.pending.toggleSplit = true;
    }
  }

  private getPad(player: PlayerIndex): Gamepad | null {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const [index, p] of this.padToPlayer) {
      if (p === player) {
        const pad = pads[index];
        if (pad && pad.connected) return pad;
      }
    }
    return null;
  }

  getControls(player: PlayerIndex, splitActive: boolean): CarControls {
    const k = this.keys;
    let throttle = 0, brake = 0, steer = 0;
    let handbrake = false;

    if (player === 0) {
      const arrows = !splitActive;
      if (k.has('KeyW') || (arrows && k.has('ArrowUp'))) throttle = 1;
      if (k.has('KeyS') || (arrows && k.has('ArrowDown'))) brake = 1;
      if (k.has('KeyA') || (arrows && k.has('ArrowLeft'))) steer -= 1;
      if (k.has('KeyD') || (arrows && k.has('ArrowRight'))) steer += 1;
      handbrake = k.has('Space');
    } else {
      if (k.has('ArrowUp')) throttle = 1;
      if (k.has('ArrowDown')) brake = 1;
      if (k.has('ArrowLeft')) steer -= 1;
      if (k.has('ArrowRight')) steer += 1;
      handbrake = k.has('ControlRight') || k.has('Numpad0');
    }

    let digitalSteer = steer !== 0;
    const pad = this.getPad(player);
    if (pad) {
      const padSteer = applyDeadzone(pad.axes[0] ?? 0);
      if (Math.abs(padSteer) > Math.abs(steer)) {
        steer = padSteer;
        digitalSteer = false;
      }
      throttle = Math.max(throttle, pad.buttons[BTN_RT]?.value ?? 0);
      brake = Math.max(brake, pad.buttons[BTN_LT]?.value ?? 0);
      handbrake = handbrake || !!pad.buttons[BTN_A]?.pressed || !!pad.buttons[BTN_RB]?.pressed;
    }

    // Клавиша отпущена — руль тоже «цифровой» (быстрый возврат), если стик не трогали.
    if (steer === 0 && !pad) digitalSteer = true;
    return { throttle, brake, steer: Math.max(-1, Math.min(1, steer)), handbrake, digitalSteer, steerAssist: true };
  }

  /** Забрать накопленные одноразовые действия (вызывается раз за кадр). */
  consumeActions(): InputActions {
    const out: InputActions = {
      reset: [this.pending.reset[0], this.pending.reset[1]],
      toggleSplit: this.pending.toggleSplit,
      toggleOrientation: this.pending.toggleOrientation,
      toggleMute: this.pending.toggleMute,
      repair: this.pending.repair,
      back: this.pending.back,
    };
    Object.assign(this.pending, this.emptyActions());
    return out;
  }

  /** Опциональная вибрация (если устройство поддерживает vibrationActuator). */
  rumble(player: PlayerIndex, strength: number, durationMs: number): void {
    const pad = this.getPad(player);
    const act = (pad as unknown as { vibrationActuator?: HapticActuatorLike | null })?.vibrationActuator;
    if (!act || typeof act.playEffect !== 'function') return;
    act
      .playEffect('dual-rumble', {
        duration: durationMs,
        startDelay: 0,
        strongMagnitude: Math.min(1, strength),
        weakMagnitude: Math.min(1, strength * 0.6),
      })
      .catch(() => { /* не все платформы поддерживают — игнорируем */ });
  }
}
