// The CAPE layer: convective available potential energy at the surface, from NOAA GFS. It shows
// how much fuel thunderstorms would have. Drawing and timeline are in raster-map.ts.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { addRasterMap } from './raster-map';

/** J/kg to colour, read off the scale of the WeatherLayers demo: greys, then blue to magenta. */
const PALETTE: [number, string][] = [
  [0, '#29292900'],
  [90, '#e4e4e4'],
  [250, '#9c9c9c'],
  [500, '#2aa6fd'],
  [750, '#2ac1fd'],
  [1000, '#31e3f2'],
  [1250, '#4af9d5'],
  [1500, '#75fda9'],
  [2000, '#c7fd59'],
  [2250, '#f3eb30'],
  [2500, '#fdc42a'],
  [3000, '#fd682a'],
  [3500, '#dd2f2a'],
  [4000, '#951b1b'],
  [4500, '#98003f'],
  [5000, '#980080'],
  [5500, '#b300cd'],
  [6000, '#e000fd'],
  [6500, '#fd00fd'],
  [7500, '#f515f5'],
];

export function addCape(map: MapLibreMap): void {
  addRasterMap(map, { key: 'cape', label: 'CAPE', title: 'Convective Available Potential Energy', unit: 'J/kg', palette: PALETTE, scale: 1 / 30, opacity: 0.85 });
}
