import type { RaceSession } from '../race/RaceSession';

const fmtTime = (t: number): string => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Оверлей заезда: отсчёт, место, круг, время, таблица позиций, итог. */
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

  /**
   * @param names имена участников в порядке RaceSession: игрок(и), затем соперники.
   */
  update(race: RaceSession, names: string[]): void {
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
    const lines = [`<b>Круг ${lapShown}/${race.laps}</b> · ${fmtTime(race.elapsed)}`];
    if (r.lapTimes.length) lines.push(`последний круг ${r.lapTimes[r.lapTimes.length - 1].toFixed(2)} с`);

    if (race.racers.length > 1) {
      const order = race.order();
      lines.push(`<span class="race-place">${order.indexOf(0) + 1}<small>/${order.length}</small></span>`);
      // Таблица позиций: отставание по дистанции в метрах от лидера неинформативно — показываем круги/прогресс
      const leader = race.racers[order[0]].totalProgress;
      for (const idx of order) {
        const gap = leader - race.racers[idx].totalProgress;
        const me = idx === 0;
        const gapText = idx === order[0] ? '' : gap >= 1 ? ` +${Math.floor(gap)} кр.` : ` −${Math.round(gap * 100)}%`;
        lines.push(`<span class="${me ? 'me' : ''}">${order.indexOf(idx) + 1}. ${esc(names[idx] ?? '?')}${gapText}</span>`);
      }
    }
    this.info.innerHTML = lines.join('<br>');
  }
}
