import { logger } from './debug/Logger';
logger.install(); // первым: журнал ловит всё, включая ошибки загрузки

import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';
import { CareerManager } from './career/CareerManager';
import { playDuel } from './career/DuelFlow';
import { playTournamentStage } from './career/TournamentFlow';
import { DialogUI } from './ui/DialogUI';
import { GarageUI } from './ui/GarageUI';
import { VEHICLES } from './data/vehicles';
import type { CareerState } from './career/CareerState';

/** Компактный снимок карьеры для журнала. */
function careerSnapshot(s: Readonly<CareerState>): unknown {
  return {
    money: s.money,
    garage: s.garage.map((c) => ({ spec: c.specId, hp: c.health, uid: c.uid.slice(0, 8) })),
    active: s.activeCarUid?.slice(0, 8) ?? null,
    tournament: s.tournament
      ? { id: s.tournament.id, stage: s.tournament.stage, car: s.tournament.carUid.slice(0, 8), prize: s.tournament.prizeMoney }
      : null,
    rivals: Object.values(s.rivals).map((r) => ({ id: r.id, respect: r.respect, car: r.carSpecId, hp: r.carHealth, score: `${r.duelsWonByPlayer}:${r.duelsLostByPlayer}` })),
    bankrupt: s.bankrupt,
  };
}

async function bootstrap(): Promise<void> {
  await RAPIER.init(); // асинхронная инициализация WASM (CLAUDE.md)
  console.info(`[Boot] Rapier ${RAPIER.version()} инициализирован`);
  const container = document.getElementById('app');
  if (!container) throw new Error('#app не найден');

  const game = new Game(container);
  const career = new CareerManager();
  logger.career('loaded', careerSnapshot(career.state));
  career.onChange((s) => logger.career('changed', careerSnapshot(s)));
  const dialog = new DialogUI(container);
  new GarageUI(container, career, {
    duel: (rivalId, stakeUid) => playDuel({ career, game, dialog }, rivalId, stakeUid),
    tournamentStage: () => playTournamentStage({ career, game }),
    testDrive: async (players, trackId) => {
      await game.startSession({
        kind: 'free',
        cars: VEHICLES.slice(0, 2).map((spec) => ({ spec, health: 100 })),
        twoPlayers: players === 2,
        traffic: 8,
        trackId,
      });
    },
    tracks: game.trackList,
  });
  (window as unknown as { __career: CareerManager }).__career = career; // отладка из консоли
  game.start();
}

bootstrap().catch((err) => {
  console.error('[Boot] ошибка запуска', err);
  document.body.insertAdjacentHTML('beforeend', `<pre style="color:#f66;padding:16px">${String(err)}</pre>`);
});
