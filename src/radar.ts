// The Radar (GFS) layer: simulated radar reflectivity 1000 m above ground. It is a model
// forecast; the Rain layer is the observed radar. Drawing and timeline are in raster-map.ts.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { addRasterMap } from './raster-map';

/** dBZ to colour, read off the scale of the WeatherLayers demo. It fades in from nothing at 0
 * (the last two digits of the first stop). Hex strings, so there is no doubt about the alpha scale. */
const PALETTE: [number, string][] = [
  [0, '#514d9e00'],
  [6, '#514d9e'],
  [9, '#4d59b5'],
  [12, '#4776ba'],
  [15, '#4194b5'],
  [18, '#49af84'],
  [21, '#50c55c'],
  [24, '#57cf47'],
  [27, '#7ad743'],
  [30, '#aae042'],
  [33, '#c4e63c'],
  [36, '#dbd63a'],
  [39, '#e6b03d'],
  [42, '#e2824c'],
  [45, '#d8535f'],
  [48, '#b93461'],
  [51, '#9f215a'],
  [54, '#831844'],
  [57, '#b0748c'],
  [60, '#f9f4f6'],
];

export function addRadar(map: MapLibreMap): void {
  addRasterMap(map, { key: 'radar', label: 'Radar', title: 'Reflectivity', unit: 'dBZ', palette: PALETTE, scale: 4, opacity: 1 });
}
