import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';
import { CareerManager } from './career/CareerManager';
import { playDuel } from './career/DuelFlow';
import { playTournamentStage } from './career/TournamentFlow';
import { DialogUI } from './ui/DialogUI';
import { GarageUI } from './ui/GarageUI';
import { VEHICLES } from './data/vehicles';

async function bootstrap(): Promise<void> {
  await RAPIER.init(); // асинхронная инициализация WASM (CLAUDE.md)
  console.info(`[Boot] Rapier ${RAPIER.version()} инициализирован`);
  const container = document.getElementById('app');
  if (!container) throw new Error('#app не найден');

  const game = new Game(container);
  const career = new CareerManager();
  const dialog = new DialogUI(container);
  new GarageUI(container, career, {
    duel: (rivalId, stakeUid) => playDuel({ career, game, dialog }, rivalId, stakeUid),
    tournamentStage: () => playTournamentStage({ career, game }),
    testDrive: async (players) => {
      await game.startSession({
        kind: 'free',
        cars: VEHICLES.slice(0, 2).map((spec) => ({ spec, health: 100 })),
        twoPlayers: players === 2,
        traffic: 8,
      });
    },
  });
  (window as unknown as { __career: CareerManager }).__career = career; // отладка из консоли
  game.start();
}

bootstrap().catch((err) => {
  console.error('[Boot] ошибка запуска', err);
  document.body.insertAdjacentHTML('beforeend', `<pre style="color:#f66;padding:16px">${String(err)}</pre>`);
});
