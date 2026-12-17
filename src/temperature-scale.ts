// The numbers behind the temperature scale: the colour ramp, the ruler and the
// named bands. No DOM here, so it can be tested.
//
// The ramp is also in api/temperature.ts, which paints the tiles with it, so
// the bar and the map always agree. Change the two together.

export type Rgb = [number, number, number];
export type Unit = 'C' | 'F';

/** Degrees C to colour. The tiles blend linearly between these stops, and so does the bar. */
export const RAMP: ReadonlyArray<readonly [number, Rgb]> = [
  [-40, [58, 12, 120]],
  [-25, [48, 60, 170]],
  [-10, [40, 130, 220]],
  [0, [120, 200, 240]],
  [10, [150, 225, 170]],
  [18, [250, 245, 200]],
  [25, [250, 200, 90]],
  [32, [240, 120, 40]],
  [40, [200, 30, 30]],
  [48, [120, 0, 30]],
];

/** The cold and hot ends of the scale, in degrees C. */
export const MIN_C = -40;
export const MAX_C = 48;

/** What each landmark on the scale is called, in degrees C. */
export const BANDS: ReadonlyArray<{ c: number; name: string }> = [
  { c: 40, name: 'Extreme heat' },
  { c: 30, name: 'Hot' },
  { c: 20, name: 'Mild' },
  { c: 10, name: 'Cool' },
  { c: 0, name: 'Freezing' },
  { c: -10, name: 'Cold' },
  { c: -20, name: 'Very cold' },
  { c: -40, name: 'Extreme cold' },
];

export const toUnit = (c: number, unit: Unit): number => (unit === 'C' ? c : (c * 9) / 5 + 32);
export const fromUnit = (value: number, unit: Unit): number => (unit === 'C' ? value : ((value - 32) * 5) / 9);

/** Where a temperature sits on the bar: 0 at the hot end (top), 100 at the cold end (bottom). */
export const percentAt = (c: number): number => ((MAX_C - c) / (MAX_C - MIN_C)) * 100;

/** The ramp's colour at a temperature; beyond either end, the end colour. */
export function colorAt(t: number): Rgb {
  const first = RAMP[0]!;
  const last = RAMP[RAMP.length - 1]!;
  if (t <= first[0]) return [...first[1]];
  if (t >= last[0]) return [...last[1]];
  for (let i = 1; i < RAMP.length; i++) {
    const [t1, c1] = RAMP[i]!;
    if (t > t1) continue;
    const [t0, c0] = RAMP[i - 1]!;
    const f = (t - t0) / (t1 - t0);
    return [0, 1, 2].map(k => Math.round(c0[k]! + (c1[k]! - c0[k]!) * f)) as Rgb;
  }
  return [...last[1]];
}

/** The bar's fill: the ramp from hot at the top to cold at the bottom. */
export function gradient(): string {
  const stops = [...RAMP]
    .reverse()
    .map(([t, [r, g, b]]) => `rgb(${r}, ${g}, ${b}) ${percentAt(t).toFixed(2)}%`);
  return `linear-gradient(to bottom, ${stops.join(', ')})`;
}

export interface Tick {
  /** In the unit asked for. */
  value: number;
  percent: number;
  /** Major ticks carry a number. */
  major: boolean;
}

const STEPS: Record<Unit, { minor: number; major: number }> = {
  C: { minor: 5, major: 10 },
  F: { minor: 10, major: 20 },
};

/** The ruler: a tick at every round value in the unit, a number on every other kind. */
export function ticks(unit: Unit): Tick[] {
  const { minor, major } = STEPS[unit];
  const lo = Math.ceil(toUnit(MIN_C, unit) / minor) * minor;
  const hi = Math.floor(toUnit(MAX_C, unit) / minor) * minor;
  const out: Tick[] = [];
  for (let value = lo; value <= hi; value += minor) {
    out.push({ value, percent: percentAt(fromUnit(value, unit)), major: value % major === 0 });
  }
  return out;
}

/** A whole number with a real minus sign, and never a negative zero. */
export function formatValue(value: number): string {
  const r = Math.round(value);
  return r < 0 ? `\u2212${-r}` : String(r);
}
