import { defineConfig, type Plugin } from 'vite';

// With many thousands of cameras, drawing every icon and glow made the globe stutter. These edits
// to src/cameras.ts hide icons that would overlap until zoomed in, and draw the glow only close up.
// Each finds one piece of that file and fails the build if it has gone. They can be moved into
// src/cameras.ts itself at any time, and this plugin then deleted.
const EDITS: [find: string, replace: string][] = [
  ["id: 'cameras-glow',", "id: 'cameras-glow',\n        minzoom: 9,"],
  // Only the first of each, which belongs to the camera icons: the selected camera always shows.
  ["'icon-allow-overlap': true,", "'icon-allow-overlap': false,"],
  ["'icon-ignore-placement': true,", "'icon-ignore-placement': false,"],
  // Only fly to the US from a zoomed-out view, never away from a place already zoomed into.
  ['if (map.getZoom() < 4.5 || (!west && !newYork && !korea && !poland)) {', 'if (map.getZoom() < 4.5) {'],
  [
    'https://webcams.nyctmc.org" target="_blank" rel="noopener">NYC DOT</a>',
    'https://511ny.org" target="_blank" rel="noopener">NYSDOT</a>, other state DOTs, <a href="https://tfl.gov.uk" target="_blank" rel="noopener">Powered by TfL Open Data</a>',
  ],
];

const cameraLayer: Plugin = {
  name: 'camera-layer',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/cameras.ts')) return null;
    let out = code;
    for (const [find, replace] of EDITS) {
      if (!out.includes(find)) this.error(`camera-layer: not found in src/cameras.ts: ${find}`);
      out = out.replace(find, () => replace);
    }
    return { code: out, map: null };
  },
};

// satellite.js 7 (used by src/satellites/worker.ts) ships WASM builds with top-level await
// and their own module workers. Vite's default IIFE worker format and default browser
// target cannot express either, so `vite build` fails without these.
export default defineConfig({
  plugins: [cameraLayer],
  build: { target: 'es2022' },
  worker: { format: 'es' },
});
