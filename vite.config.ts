import { defineConfig, type Plugin } from 'vite';

// With many thousands of cameras, one icon and glow each made the globe stutter. These edits to
// src/cameras.ts group nearby cameras into one dot until zoomed in. Each finds one piece of that
// file and fails the build if it has gone, so a change there cannot silently drop the grouping.
// They can be moved into src/cameras.ts itself at any time, and this plugin then deleted.
const SINGLE = "filter: ['!', ['has', 'point_count']],";

const CLUSTER_LAYER = `if (!map.getLayer('cameras-cluster'))
      map.addLayer({
        id: 'cameras-cluster',
        type: 'circle',
        source: SOURCE,
        filter: ['has', 'point_count'],
        paint: {
          'circle-radius': ['step', ['get', 'point_count'], 7, 25, 10, 100, 14, 500, 18],
          'circle-color': '#4fd8f5',
          'circle-opacity': 0.55,
          'circle-stroke-width': 1,
          'circle-stroke-color': '#bff3ff',
        },
      });
    `;

const CLICK = `if (cam) return choose(cam);
    if (!on || !map.getLayer('cameras-cluster')) return;
    const group = map.queryRenderedFeatures(e.point, { layers: ['cameras-cluster'] })[0];
    if (!group) return;
    const center = (group.geometry as unknown as { coordinates: [number, number] }).coordinates;
    void map.getSource<GeoJSONSource>(SOURCE)?.getClusterExpansionZoom(group.properties.cluster_id)
      .then(zoom => map.easeTo({ center, zoom }));`;

const EDITS: [find: string, replace: string][] = [
  ["type: 'geojson',", "type: 'geojson',\n        cluster: true,\n        clusterRadius: 50,\n        clusterMaxZoom: 11,"],
  ["const LAYERS = [", "const LAYERS = ['cameras-cluster', "],
  ["id: 'cameras-glow',", "id: 'cameras-glow',\n        " + SINGLE],
  ["id: 'cameras-icon',", "id: 'cameras-icon',\n        " + SINGLE],
  ['// Last, so the open camera', CLUSTER_LAYER + '// Last, so the open camera'],
  ['if (cam) choose(cam);', CLICK],
  // Only fly to the US from a zoomed-out view, never away from a place already zoomed into.
  ['if (map.getZoom() < 4.5 || (!west && !newYork && !korea && !poland)) {', 'if (map.getZoom() < 4.5) {'],
  [
    'https://webcams.nyctmc.org" target="_blank" rel="noopener">NYC DOT</a>',
    'https://511ny.org" target="_blank" rel="noopener">NYSDOT</a>, other state DOTs, <a href="https://tfl.gov.uk" target="_blank" rel="noopener">Powered by TfL Open Data</a>',
  ],
];

const cameraClusters: Plugin = {
  name: 'camera-clusters',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/cameras.ts')) return null;
    let out = code;
    for (const [find, replace] of EDITS) {
      if (!out.includes(find)) this.error(`camera-clusters: not found in src/cameras.ts: ${find}`);
      out = out.replace(find, () => replace);
    }
    return { code: out, map: null };
  },
};

// satellite.js 7 (used by src/satellites/worker.ts) ships WASM builds with top-level await
// and their own module workers. Vite's default IIFE worker format and default browser
// target cannot express either, so `vite build` fails without these.
export default defineConfig({
  plugins: [cameraClusters],
  build: { target: 'es2022' },
  worker: { format: 'es' },
});
