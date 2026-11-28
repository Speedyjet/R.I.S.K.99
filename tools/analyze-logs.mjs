#!/usr/bin/env node
// Анализ журнала игры: node tools/analyze-logs.mjs [файл.jsonl | --all]
// Без аргументов — последняя сессия в logs/.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.cwd(), 'logs');
if (!existsSync(dir)) {
  console.log('Папки logs/ нет — запусти игру через npm run dev и поиграй.');
  process.exit(0);
}
const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
const arg = process.argv[2];
const chosen = arg === '--all' ? files : arg ? [arg.replace(/^logs[\\/]/, '')] : files.slice(-1);
if (chosen.length === 0) {
  console.log('В logs/ пока нет сессий.');
  process.exit(0);
}

const fmt = (t) => {
  const s = t / 1000;
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};
const money = (v) => '$' + Math.round(v).toLocaleString('ru-RU');

for (const file of chosen) {
  const entries = readFileSync(join(dir, file), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => a.t - b.t);
  const last = entries[entries.length - 1];
  console.log(`\n══════ ${file} · ${entries.length} записей · длительность ${fmt(last?.t ?? 0)}`);

  // --- ошибки и предупреждения
  const errs = entries.filter((e) => e.kind === 'error' || (e.kind === 'console' && (e.type === 'error' || e.type === 'warn')));
  console.log(`\n▸ Ошибки/предупреждения: ${errs.length}`);
  for (const e of errs.slice(0, 15)) console.log(`  ${fmt(e.t)} [${e.type}] ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}`.slice(0, 300));

  // --- заезды
  console.log('\n▸ Заезды');
  let cur = null;
  const sessions = [];
  for (const e of entries) {
    if (e.type === 'session.start' && e.data?.cars) { cur = { start: e, impacts: [], tele: [], resets: 0, end: null }; sessions.push(cur); }
    else if (!cur) continue;
    else if (e.type === 'impact') cur.impacts.push(e);
    else if (e.kind === 'telemetry') cur.tele.push(e);
    else if (e.type === 'car.reset') cur.resets++;
    else if (e.type === 'session.end') { cur.end = e; cur = null; }
  }
  for (const s of sessions) {
    const d = s.start.data;
    const cars = d.cars.map((c) => `${c.spec}(${c.health}%)`).join(', ');
    const opp = d.opponents?.length ? ` · соперники: ${d.opponents.map((o) => `${o.name.split(' ')[0]}(${o.spec.split('-')[1]}, ${o.skill})`).join(', ')}` : '';
    console.log(`  ${fmt(s.start.t)} ${d.kind}${d.laps ? ` ${d.laps} кр.` : ''}${d.targetTime ? ` эталон ${d.targetTime} с` : ''}${d.traffic ? ` трафик ${d.traffic}` : ''} · ${cars}${opp}`);
    if (s.end) {
      const r = s.end.data;
      const verdict = r.completed ? `финиш ${r.time?.toFixed(2)} с${d.targetTime ? (r.time < d.targetTime ? ' (быстрее эталона)' : ` (+${(r.time - d.targetTime).toFixed(2)} к эталону)`) : ''}` : d.kind === 'free' ? 'выход' : 'СХОД';
      console.log(`     итог: ${verdict} · круги [${(r.lapTimes ?? []).map((x) => x.toFixed(2)).join(', ')}] · корпус на финише ${r.healths.join('/')}% · ${fmt(s.end.t - s.start.t)}`);
      if (r.field?.length > 1) {
        const sorted = [...r.field].sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
        console.log(`     места: ${sorted.map((f, i) => `${i + 1}. ${f.driver === 'player' ? 'ТЫ' : f.driver} ${f.time === null ? 'сход' : f.time.toFixed(2) + (f.projected ? '*' : '')}`).join(' · ')}`);
      }
    } else console.log('     (не завершён — вкладку закрыли или журнал оборван)');
    const p0 = s.tele.filter((e) => e.data.player === 0);
    if (p0.length) {
      const vs = p0.map((e) => Math.abs(e.data.v));
      const air = p0.filter((e) => e.data.wheels < 4).length;
      console.log(`     скорость: макс ${Math.max(...vs)} км/ч, средняя ${(vs.reduce((a, b) => a + b, 0) / vs.length).toFixed(0)} км/ч · не все колёса на земле ${((air / p0.length) * 100).toFixed(0)}% времени · сбросов R: ${s.resets}`);
      const inCorner = (d) => (d.progress > 0.25 && d.progress < 0.5) || (d.progress > 0.75 && d.progress < 1);
      // без стояния на старте: во время отсчёта машина на ручнике без газа — это не ввод игрока
      const withInput = p0.filter((e) => e.data.thr !== undefined && e.data.lap !== null && !(e.data.v === 0 && e.data.thr === 0));
      if (withInput.length) {
        const avg = (arr, f) => (arr.length ? arr.reduce((a, e) => a + f(e.data), 0) / arr.length : 0);
        const c = withInput.filter((e) => inCorner(e.data)), st = withInput.filter((e) => !inCorner(e.data));
        const pct = (arr, f) => (arr.length ? Math.round((arr.filter((e) => f(e.data)).length / arr.length) * 100) : 0);
        console.log(`     повороты: скорость ${avg(c, (d) => d.v).toFixed(0)} км/ч, газ ${Math.round(avg(c, (d) => d.thr) * 100)}%, тормоз ${pct(c, (d) => d.brk > 0)}% времени, ручник ${pct(c, (d) => d.hb)}% · прямые: газ ${Math.round(avg(st, (d) => d.thr) * 100)}%, тормоз ${pct(st, (d) => d.brk > 0)}%`);
        const fps = withInput.map((e) => e.data.fps).filter((x) => x > 0);
        if (fps.length) console.log(`     FPS: мин ${Math.min(...fps)}, средний ${Math.round(fps.reduce((a, b) => a + b, 0) / fps.length)}`);
      }
    }
    if (s.impacts.length) {
      const total = s.impacts.reduce((a, e) => a + e.data.damage, 0);
      console.log(`     удары: ${s.impacts.length}, урон суммарно ${total.toFixed(1)}%`);
      for (const e of [...s.impacts].sort((a, b) => b.data.damage - a.data.damage).slice(0, 5)) {
        const i = e.data;
        console.log(`       ${fmt(e.t)} −${i.damage}% (Δv ${i.dv} м/с на ${i.speedKmh} км/ч)${i.with ? ` с: ${i.with}` : ''} прогресс ${i.progress} (${i.x}, ${i.z}) → ${i.health}%${i.wrecked ? ' РАЗБИТА' : ''}`);
      }
      // где на трассе бьются чаще: 10 секторов круга
      const sectors = new Array(10).fill(0);
      for (const e of s.impacts) sectors[Math.min(9, Math.floor(e.data.progress * 10))] += e.data.damage;
      console.log(`     урон по секторам круга (0 = старт): ${sectors.map((v) => v.toFixed(0)).join(' | ')}`);
    }
  }

  // --- действия игрока в гараже
  const clicks = entries.filter((e) => e.type === 'ui.click' || e.type === 'ui.confirm' || e.type === 'ui.message');
  console.log(`\n▸ Действия в гараже: ${clicks.length}`);
  for (const e of clicks) {
    const d = e.data;
    const text = e.type === 'ui.click' ? `клик ${d.action}${d.tour ? ' ' + d.tour : ''}${d.rival ? ' ' + d.rival : ''}${d.spec ? ' ' + d.spec : ''} (${money(d.money)})`
      : e.type === 'ui.confirm' ? `подтверждение ${d.action}: ${d.ok ? 'да' : 'нет'}` : `сообщение: ${d.text}`;
    console.log(`  ${fmt(e.t)} ${text}`);
  }

  // --- диалоги
  const dlg = entries.filter((e) => e.type === 'dialog.choice' || e.type === 'dialog.end');
  if (dlg.length) {
    console.log('\n▸ Диалоги');
    for (const e of dlg) console.log(`  ${fmt(e.t)} ${e.type === 'dialog.choice' ? `[${e.data.knot}] выбор: ${e.data.text}` : `[${e.data.knot}] итог: ${JSON.stringify(e.data.outputs)}`}`);
  }

  // --- карьера
  const car = entries.filter((e) => e.kind === 'career');
  if (car.length) {
    console.log('\n▸ Карьера (изменения денег и турнира)');
    let prev = null;
    for (const e of car) {
      const s = e.data;
      const parts = [];
      if (!prev || prev.money !== s.money) parts.push(`деньги ${money(s.money)}${prev ? ` (${s.money - prev.money >= 0 ? '+' : ''}${money(s.money - prev.money)})` : ''}`);
      const tour = s.tournament ? `${s.tournament.id} этап ${s.tournament.stage + 1}` : 'нет';
      const ptour = prev?.tournament ? `${prev.tournament.id} этап ${prev.tournament.stage + 1}` : 'нет';
      if (!prev || tour !== ptour) parts.push(`турнир: ${tour}`);
      const garage = s.garage.map((g) => `${g.spec}:${g.hp}%`).join(', ') || 'пусто';
      const pgarage = prev ? prev.garage.map((g) => `${g.spec}:${g.hp}%`).join(', ') || 'пусто' : null;
      if (garage !== pgarage) parts.push(`гараж: ${garage}`);
      if (s.bankrupt && !prev?.bankrupt) parts.push('БАНКРОТСТВО');
      if (parts.length) console.log(`  ${fmt(e.t)} ${e.type === 'loaded' ? '(загрузка) ' : ''}${parts.join(' · ')}`);
      prev = s;
    }
  }

  const hitches = entries.filter((e) => e.type === 'perf.hitch');
  if (hitches.length) console.log(`\n▸ Подвисания кадра ≥ 200 мс: ${hitches.length} (худшее ${Math.max(...hitches.map((e) => e.data.frameMs))} мс; в заезде: ${hitches.filter((e) => e.data.inSession).length})`);
  const respawns = entries.filter((e) => e.type === 'traffic.respawn');
  if (respawns.length) console.log(`\n▸ Трафик переставлен: ${respawns.length} раз (${respawns.filter((e) => e.data.wrecked).length} — разбит)`);
}
