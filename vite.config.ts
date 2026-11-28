import { defineConfig, type Plugin } from 'vite';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Только для dev-сервера: игра шлёт пачки событий POST /__log,
 * плагин дописывает их в logs/session-<id>.jsonl (по строке JSON на событие).
 * Анализ: npm run logs  (tools/analyze-logs.mjs).
 */
function gameLogPlugin(): Plugin {
  const dir = join(process.cwd(), 'logs');
  return {
    name: 'risk99-game-log',
    apply: 'serve',
    configureServer(server) {
      mkdirSync(dir, { recursive: true });
      server.middlewares.use('/__log', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (chunk: string) => {
          body += chunk;
          if (body.length > 5_000_000) req.destroy(); // защита от мусора
        });
        req.on('end', () => {
          try {
            const { session, entries } = JSON.parse(body) as { session: string; entries: unknown[] };
            const safe = String(session).replace(/[^0-9A-Za-z_-]/g, '').slice(0, 40) || 'unknown';
            const lines = entries.map((e) => JSON.stringify(e)).join('\n');
            if (lines) appendFileSync(join(dir, `session-${safe}.jsonl`), lines + '\n', 'utf8');
            res.statusCode = 204;
          } catch {
            res.statusCode = 400;
          }
          res.end();
        });
      });
    },
  };
}

// rapier3d-compat встраивает WASM в base64, поэтому плагины для wasm не нужны.
export default defineConfig({
  plugins: [gameLogPlugin()],
  server: { port: 5173, open: true, watch: { ignored: ['**/logs/**'] } },
  build: { target: 'es2022' },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
