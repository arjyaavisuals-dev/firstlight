// A see-through wash of wind speed under the wind lines. Colours, range and opacity follow
// God's Eye View (MIT License, Copyright (c) 2026 Bilawal Sidhu): src/layers/wind/fields.js.
import type { ImageSource, Map as MapLibreMap } from 'maplibre-gl';
import { sampleWind, type WindGrid } from './wind-layer';

const ID = 'wind-speed-wash';
const SIZE = 512;
const MAX_SPEED = 30; // m/s, and anything faster
const MAX_LAT = 85.0511;
const STOPS = [[19, 58, 103], [40, 118, 163], [102, 201, 209], [200, 223, 172], [241, 207, 121], [238, 151, 97]];
/** Layers that colour the whole map themselves: the wash stands aside for them. */
const OTHER_MAPS = ['temperature', 'radar', 'humidity', 'solar', 'cape'];

/** The speed as a picture in web mercator, which is how an image source is stretched. */
function paint(field: WindGrid): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / SIZE))) * 180) / Math.PI;
    for (let x = 0; x < SIZE; x++) {
      const wind = sampleWind(field, ((x + 0.5) / SIZE) * 360 - 180, lat);
      if (!wind) continue;
      const t = Math.min(1, Math.hypot(wind[0], wind[1]) / MAX_SPEED);
      if (!Number.isFinite(t)) continue;
      const at = t * (STOPS.length - 1);
      const i = Math.min(STOPS.length - 2, Math.floor(at));
      const o = (y * SIZE + x) * 4;
      for (let k = 0; k < 3; k++) image.data[o + k] = STOPS[i]![k]! + (STOPS[i + 1]![k]! - STOPS[i]![k]!) * (at - i);
      image.data[o + 3] = 255 * (0.22 + 0.43 * Math.sqrt(t));
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

export function createSpeedWash(map: MapLibreMap) {
  let url: string | null = null;

  const hidden = () => OTHER_MAPS.some(id => document.getElementById(id)?.getAttribute('aria-pressed') === 'true');

  function show(): void {
    if (!url || !map.getStyle()) return;
    const coordinates: [[number, number], [number, number], [number, number], [number, number]] = [
      [-180, MAX_LAT], [180, MAX_LAT], [180, -MAX_LAT], [-180, -MAX_LAT],
    ];
    const source = map.getSource(ID) as ImageSource | undefined;
    if (source) source.updateImage({ url, coordinates });
    else map.addSource(ID, { type: 'image', url, coordinates });
    if (!map.getLayer(ID)) {
      // Under the place names, and always under the wind lines.
      const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id
        ?? (map.getLayer('wind-streamlines') ? 'wind-streamlines' : undefined);
      map.addLayer({ id: ID, type: 'raster', source: ID, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 } }, before);
    }
    sync();
  }

  function sync(): void {
    if (map.getStyle() && map.getLayer(ID)) map.setLayoutProperty(ID, 'visibility', hidden() ? 'none' : 'visible');
  }

  // Another map layer may have been switched on or off.
  const onClick = () => window.setTimeout(sync, 0);
  document.addEventListener('click', onClick);
  map.on('style.load', show);

  return {
    set(field: WindGrid): void {
      url = paint(field);
      show();
    },
    remove(): void {
      url = null;
      document.removeEventListener('click', onClick);
      map.off('style.load', show);
      if (!map.getStyle()) return;
      if (map.getLayer(ID)) map.removeLayer(ID);
      if (map.getSource(ID)) map.removeSource(ID);
    },
  };
}
