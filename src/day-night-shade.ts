// The colour of one day and night tile: clear by day, a deep blue shade by night, with city lights.
import { sunElevation } from './live-clouds';

export const TILE = 256;

const smooth = (t: number) => {
  const v = Math.max(0, Math.min(1, t));
  return v * v * (3 - 2 * v);
};

/** The sine of the sun's elevation at the middle of each row and column, worked out once a tile. */
function sunOver(z: number, x: number, y: number, time: number): (col: number, row: number) => number {
  const sine = sunElevation(time);
  const n = 2 ** z;
  // sin(el) = a(lat) + b(lat) * cos(longitude - the sun's): take it apart, so a pixel is one sum.
  const lngs = Array.from({ length: TILE }, (_, c) => ((x + (c + 0.5) / TILE) / n) * 2 * Math.PI - Math.PI);
  const lats = Array.from({ length: TILE }, (_, r) => Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (r + 0.5) / TILE)) / n))));
  const a = lats.map(lat => (sine(lat, 0) + sine(lat, Math.PI)) / 2);
  const cosine = lats.map(lat => (sine(lat, 0) - sine(lat, Math.PI)) / 2);
  const quarter = lats.map(lat => sine(lat, Math.PI / 2) - (sine(lat, 0) + sine(lat, Math.PI)) / 2);
  const cos = lngs.map(Math.cos);
  const sin = lngs.map(Math.sin);
  return (col, row) => a[row] + cosine[row] * cos[col] + quarter[row] * sin[col];
}

/** How far into night: 0 with the sun 3° up, 1 with it 8° down, easing between. */
const nightAt = (sine: number) => smooth((0.052 - sine) / 0.191);

/** Whether any of the tile is past daylight, so a day tile need not ask for its lights. */
export function hasNight(z: number, x: number, y: number, time: number): boolean {
  if (z < 3) return true;
  const over = sunOver(z, x, y, time);
  for (let row = 0; row < TILE; row += 15) for (let col = 0; col < TILE; col += 15) if (nightAt(over(col, row)) > 0) return true;
  return false;
}

/** RGBA for the tile. `lights` is NASA's night picture of the same tile, or null without it. */
export function shadeTile(z: number, x: number, y: number, time: number, lights: Uint8ClampedArray | null): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(TILE * TILE * 4);
  const over = sunOver(z, x, y, time);
  for (let row = 0; row < TILE; row++) {
    for (let col = 0; col < TILE; col++) {
      const night = nightAt(over(col, row));
      if (!night) continue;
      const i = (row * TILE + col) * 4;
      // The picture's land and sea are dim blue; only lamps are bright in red.
      const lamp = lights ? smooth((lights[i] - 40) / 150) : 0;
      out[i] = 3 + lamp * 252;
      out[i + 1] = 7 + lamp * 203;
      out[i + 2] = 22 + lamp * 108;
      out[i + 3] = night * (184 + lamp * 71);
    }
  }
  return out;
}
