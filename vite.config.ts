import { defineConfig } from 'vite';

// satellite.js 7 (used by src/satellites/worker.ts) ships WASM builds with top-level await
// and their own module workers. Vite's default IIFE worker format and default browser
// target cannot express either, so `vite build` fails without these.
export default defineConfig({
  build: { target: 'es2022' },
  worker: { format: 'es' },
});
