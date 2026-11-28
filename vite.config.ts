import { defineConfig } from 'vite';

// rapier3d-compat встраивает WASM в base64, поэтому плагины для wasm не нужны.
export default defineConfig({
  server: { port: 5173, open: true },
  build: { target: 'es2022' },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
