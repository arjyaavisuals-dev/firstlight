// The Solar layer: sunlight reaching the ground (downward short-wave radiation at the surface),
// from NOAA GFS. Drawing and timeline are in raster-map.ts.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { addRasterMap } from './raster-map';

/** W/m2 to colour, read off the scale of the WeatherLayers demo: nothing in the dark, white, then gold. */
const PALETTE: [number, string][] = [
  [0, '#29292900'],
  [500, '#ffffff'],
  [600, '#fff6c8'],
  [700, '#ffef98'],
  [800, '#ffe662'],
  [900, '#ffdf33'],
  [1000, '#ffd805'],
];

export function addSolar(map: MapLibreMap): void {
  addRasterMap(map, { key: 'solar', label: 'Solar', title: 'Downward Short-Wave Radiation Flux', unit: 'W/m²', palette: PALETTE, scale: 0.25, opacity: 0.8 });
}
