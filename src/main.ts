import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';

async function bootstrap(): Promise<void> {
  await RAPIER.init(); // асинхронная инициализация WASM (CLAUDE.md)
  console.info(`[Boot] Rapier ${RAPIER.version()} инициализирован`);
  const container = document.getElementById('app');
  if (!container) throw new Error('#app не найден');
  new Game(container).start();
}

bootstrap().catch((err) => {
  console.error('[Boot] ошибка запуска', err);
  document.body.insertAdjacentHTML('beforeend', `<pre style="color:#f66;padding:16px">${String(err)}</pre>`);
});
