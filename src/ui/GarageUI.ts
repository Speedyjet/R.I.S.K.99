import './screens.css';
import type { CareerManager } from '../career/CareerManager';
import type { DuelReport } from '../career/DuelFlow';

const money = (v: number): string => '$' + Math.round(v).toLocaleString('ru-RU');
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface GarageActions {
  /** Дуэль «Ключ на капот» с выбранным соперником, ставка — активная машина. */
  duel(rivalId: string, stakeUid: string): Promise<DuelReport>;
  /** Тест-драйв вне карьеры (1 или 2 игрока). */
  testDrive(players: 1 | 2): Promise<void>;
}

/** Главный экран карьеры (HTML-оверлей). Все изменения — через CareerManager. */
export class GarageUI {
  private readonly root: HTMLDivElement;
  private busy = false;
  private flash: { text: string; kind: 'ok' | 'err' } | null = null;
  private report: string | null = null;

  constructor(
    parent: HTMLElement,
    private readonly career: CareerManager,
    private readonly actions: GarageActions,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'garage-root';
    parent.appendChild(this.root);
    this.root.addEventListener('click', (e) => this.onClick(e));
    career.onChange(() => this.render());
    this.render();
  }

  show(): void {
    this.root.style.display = 'flex';
    this.render();
  }

  hide(): void {
    this.root.style.display = 'none';
  }

  private say(text: string, kind: 'ok' | 'err' = 'ok'): void {
    this.flash = { text, kind };
    this.render();
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!el || this.busy || el.hasAttribute('disabled')) return;
    const { action, uid, spec, rival } = el.dataset;
    const c = this.career;
    this.flash = null;
    switch (action) {
      case 'buy': {
        const r = c.buyCar(spec!);
        this.say(r.ok ? `Куплено: ${c.getSpec(spec!).brand} ${c.getSpec(spec!).model}` : r.reason!, r.ok ? 'ok' : 'err');
        break;
      }
      case 'repair': {
        const cost = c.repairCost(uid!);
        const r = c.repairCar(uid!);
        this.say(r.ok ? `Отремонтировано за ${money(cost)}` : r.reason!, r.ok ? 'ok' : 'err');
        break;
      }
      case 'sell': {
        const value = c.sellValue(uid!);
        if (!confirm(`Продать машину салону за ${money(value)}?`)) return;
        const r = c.sellCar(uid!);
        this.say(r.ok ? `Продано за ${money(value)}` : r.reason!, r.ok ? 'ok' : 'err');
        break;
      }
      case 'select':
        c.setActiveCar(uid!);
        break;
      case 'duel': {
        const stake = c.activeCar;
        if (!stake) return;
        await this.runBusy(async () => {
          const rep = await this.actions.duel(rival!, stake.uid);
          this.report = rep.accepted ? this.describeDuel(rep) : null;
        });
        break;
      }
      case 'test1':
      case 'test2':
        await this.runBusy(() => this.actions.testDrive(action === 'test1' ? 1 : 2));
        break;
      case 'close-report':
        this.report = null;
        this.render();
        break;
      case 'reset':
        if (confirm('Начать карьеру заново? Текущее сохранение будет удалено.')) {
          c.reset();
          this.report = null;
          this.say('Новая карьера начата');
        }
        break;
    }
  }

  private async runBusy(fn: () => Promise<void>): Promise<void> {
    this.busy = true;
    this.hide();
    try {
      await fn();
    } catch (err) {
      console.error(err);
      this.flash = { text: String(err instanceof Error ? err.message : err), kind: 'err' };
    } finally {
      this.busy = false;
      this.show();
    }
  }

  private describeDuel(rep: DuelReport): string {
    const o = rep.outcome!;
    const s = rep.setup!;
    const time = rep.race?.time != null ? `${rep.race.time.toFixed(2)} с` : 'не финишировал';
    const lines = [
      `<h2 class="${o.won ? 'win' : 'lose'}">${o.won ? 'ПОБЕДА' : 'ПОРАЖЕНИЕ'}</h2>`,
      `<div>Твоё время: <b>${time}</b> · эталон ${esc(s.rival.name)}: <b>${s.targetTime.toFixed(1)} с</b></div>`,
    ];
    if (o.carGained) lines.push(`<div>+ ${esc(s.prizeSpec.brand)} ${esc(s.prizeSpec.model)} (${o.carGained.health}%) в гараже</div>`);
    if (o.prizeSoldFor > 0) lines.push(`<div>Гараж полон — ${esc(s.prizeSpec.model)} продана салону за ${money(o.prizeSoldFor)}</div>`);
    if (o.carLostSpecId) lines.push(`<div>− ${esc(s.stakeSpec.brand)} ${esc(s.stakeSpec.model)} уехала к сопернику</div>`);
    if (o.moneyDelta !== 0) lines.push(`<div>Деньги: ${o.moneyDelta > 0 ? '+' : '−'}${money(Math.abs(o.moneyDelta))}</div>`);
    if (o.bankrupt) lines.push(`<div class="lose"><b>БАНКРОТСТВО</b> — ни машин, ни денег на новую.</div>`);
    return lines.join('');
  }

  render(): void {
    const c = this.career;
    const st = c.state;
    const garage = st.garage.map((car) => {
      const spec = c.getSpec(car.specId);
      const active = car.uid === st.activeCarUid;
      const repair = c.repairCost(car.uid);
      const hpColor = car.health > 60 ? '#39c26b' : car.health > 30 ? '#e0b030' : '#e04030';
      return `
        <div class="g-card ${active ? 'active' : ''}">
          <div class="g-title">${active ? '★ ' : ''}${esc(spec.brand)} ${esc(spec.model)}</div>
          <div class="g-sub">${spec.year} · класс ${spec.class} · ${spec.drivetrain} · ${spec.topSpeedKmh} км/ч${car.acquiredBy === 'duel' ? ' · выиграна' : ''}</div>
          <div class="g-hp"><div style="width:${car.health}%;background:${hpColor}"></div></div>
          <div class="g-sub">Корпус ${car.health}%${car.health <= 0 ? ' — РАЗБИТА' : ''}</div>
          <div class="g-btns">
            ${active ? '' : `<button data-action="select" data-uid="${car.uid}">Выбрать</button>`}
            <button data-action="repair" data-uid="${car.uid}" ${repair === 0 || repair > st.money ? 'disabled' : ''}>
              ${repair === 0 ? 'Ремонт не нужен' : `Ремонт ${money(repair)}`}</button>
            <button class="secondary" data-action="sell" data-uid="${car.uid}">Продать ${money(c.sellValue(car.uid))}</button>
          </div>
        </div>`;
    }).join('') || '<div class="g-empty">Гараж пуст — купи машину в салоне.</div>';

    const dealer = c.dealerCars.map((spec) => {
      const can = c.canBuy(spec.id);
      return `
        <div class="g-card">
          <div class="g-title">${esc(spec.brand)} ${esc(spec.model)}</div>
          <div class="g-sub">${spec.year} · класс ${spec.class} · ${spec.drivetrain} · ${spec.topSpeedKmh} км/ч · ${spec.mass} кг</div>
          <div class="g-btns">
            <button data-action="buy" data-spec="${spec.id}" ${can.ok ? '' : 'disabled'} title="${esc(can.reason ?? '')}">
              Купить ${money(spec.price)}</button>
            ${can.ok ? '' : `<span class="g-reason">${esc(can.reason ?? '')}</span>`}
          </div>
        </div>`;
    }).join('');

    const stake = c.activeCar;
    const rivals = Object.values(st.rivals).map((rs) => {
      const rival = c.getRival(rs.id);
      const rcar = rs.carSpecId ? c.getSpec(rs.carSpecId) : null;
      const check = stake ? c.canStartDuel(rs.id, stake.uid) : { ok: false, reason: 'Нет машины для ставки' };
      const stakeSpec = stake ? c.getSpec(stake.specId) : null;
      return `
        <div class="g-card duel">
          <div class="g-title">${esc(rival.name)} «${esc(rival.nickname)}»</div>
          <div class="g-sub">Ставит: ${rcar ? `${esc(rcar.brand)} ${esc(rcar.model)} (${rs.carHealth}%)` : '— нечего ставить'}</div>
          <div class="g-sub">Отношение: ${rs.respect > 0 ? '+' : ''}${rs.respect} · эталон ${c.duelTargetTime(rs.id).toFixed(1)} с за 2 круга
            · счёт ${rs.duelsWonByPlayer}:${rs.duelsLostByPlayer}</div>
          <div class="g-sub">Твоя ставка: ${stakeSpec ? `${esc(stakeSpec.brand)} ${esc(stakeSpec.model)} (${stake!.health}%)` : '—'}</div>
          <div class="g-btns">
            <button class="hot" data-action="duel" data-rival="${rs.id}" ${check.ok ? '' : 'disabled'}>Ключ на капот</button>
            ${check.ok ? '' : `<span class="g-reason">${esc(check.reason ?? '')}</span>`}
          </div>
        </div>`;
    }).join('');

    this.root.innerHTML = `
      <div class="g-panel">
        <div class="g-header">
          <div class="g-logo">R.I.S.K.99</div>
          <div class="g-money">${money(st.money)}</div>
        </div>
        ${st.bankrupt ? '<div class="g-flash err">БАНКРОТСТВО. Карьера окончена — начни новую.</div>' : ''}
        ${this.flash ? `<div class="g-flash ${this.flash.kind}">${esc(this.flash.text)}</div>` : ''}
        ${this.report ? `<div class="g-report">${this.report}<button data-action="close-report">OK</button></div>` : ''}
        <div class="g-cols">
          <section><h3>Гараж ${st.garage.length}/${st.garageSlots}</h3>${garage}</section>
          <section><h3>Салон</h3>${dealer}</section>
          <section><h3>Ключ на капот</h3>${rivals}
            <h3>Тест-драйв</h3>
            <div class="g-card"><div class="g-sub">Обе машины салона, 100%, без влияния на карьеру. Esc — выход.</div>
              <div class="g-btns"><button data-action="test1">1 игрок</button><button data-action="test2">2 игрока</button></div>
            </div>
          </section>
        </div>
        <div class="g-footer">
          <span>Дуэлей: ${st.stats.duelsWon}–${st.stats.duelsLost} · на ремонт потрачено ${money(st.stats.moneySpentOnRepairs)}</span>
          <button class="secondary" data-action="reset">Новая карьера</button>
        </div>
      </div>`;
  }
}
