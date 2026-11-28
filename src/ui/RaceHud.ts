import type { RaceSession } from '../race/RaceSession';

const fmtTime = (t: number): string => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};

/** Оверлей заезда: отсчёт, круг, время, отставание от эталона соперника, итог. */
export class RaceHud {
  private readonly root: HTMLDivElement;
  private readonly big: HTMLDivElement;
  private readonly info: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'race-hud';
    this.root.innerHTML = `<div class="race-info"></div><div class="race-big"></div>`;
    this.info = this.root.querySelector('.race-info')!;
    this.big = this.root.querySelector('.race-big')!;
    parent.appendChild(this.root);
    this.hide();
  }

  hide(): void {
    this.root.style.display = 'none';
  }

  /** Крупное сообщение по центру (итог заезда, «машина разбита»). */
  message(text: string): void {
    this.root.style.display = 'block';
    this.big.textContent = text;
  }

  update(race: RaceSession, targetTime: number | null, rivalLabel: string | null): void {
    this.root.style.display = 'block';
    const r = race.racers[0];
    if (race.phase === 'countdown') {
      this.big.textContent = String(Math.ceil(race.countdown));
    } else if (race.elapsed < 1) {
      this.big.textContent = 'ПОЕХАЛИ!';
    } else if (race.phase === 'racing') {
      this.big.textContent = '';
    }

    const lapShown = Math.min(r.lap + 1, race.laps);
    const lines = [
      `<b>Круг ${lapShown}/${race.laps}</b> · ${fmtTime(race.elapsed)}`,
    ];
    if (r.lapTimes.length) lines.push(`последний круг ${r.lapTimes[r.lapTimes.length - 1].toFixed(2)} с`);
    if (targetTime !== null) {
      lines.push(`${rivalLabel ?? 'Соперник'}: ${targetTime.toFixed(1)} с`);
      if (race.phase !== 'countdown' && r.started) {
        const d = race.deltaToTarget(0, targetTime);
        const cls = d <= 0 ? 'ahead' : 'behind';
        lines.push(`<span class="${cls}">${d <= 0 ? '−' : '+'}${Math.abs(d).toFixed(1)} с</span>`);
      }
    }
    this.info.innerHTML = lines.join('<br>');
  }
}
