// The Humidity layer: relative humidity 2 m above ground, from NOAA GFS. Drawing and timeline are
// in raster-map.ts.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { addRasterMap } from './raster-map';

/** Per cent to colour, read off the scale of the WeatherLayers demo: dry browns to wet indigo. */
const PALETTE: [number, string][] = [
  [0, '#6f290a'],
  [5, '#da5b09'],
  [10, '#f27f1c'],
  [15, '#fe9a2a'],
  [20, '#feb33f'],
  [25, '#fec450'],
  [30, '#fed470'],
  [35, '#fee392'],
  [40, '#faefcc'],
  [45, '#f7f7f7'],
  [50, '#e3eef3'],
  [55, '#d0e4ef'],
  [60, '#acd2e6'],
  [65, '#90c5de'],
  [70, '#69abd0'],
  [75, '#4292c2'],
  [80, '#2f79b6'],
  [85, '#2165ab'],
  [90, '#134b86'],
  [95, '#062f61'],
  [100, '#26094f'],
];

export function addHumidity(map: MapLibreMap): void {
  addRasterMap(map, { key: 'humidity', label: 'Humidity', title: 'Relative Humidity', unit: '%', palette: PALETTE, scale: 2, opacity: 0.8 });
}
