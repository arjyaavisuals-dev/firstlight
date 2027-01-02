// The colours of the Sea ice, Snow cover and Plant greenness layers. NASA's GIBS draws each as a
// picture in its own palette; its colour table turns a pixel back into a value, and the value is
// then painted in this app's colours. Nothing here touches the page, so it can be tested.

export type Rgba = [number, number, number, number];
export type Stop = [at: number, colour: Rgba];
export type NatureKind = 'sea-ice' | 'snow' | 'greenness';

/** Each ramp runs over 0 to 1: ice concentration, snow-covered share, and the vegetation index. */
export const RAMPS: Record<NatureKind, Stop[]> = {
  // Deep water blue through cyan to white.
  'sea-ice': [[0.15, [33, 72, 150, 150]], [0.5, [52, 150, 205, 205]], [0.8, [150, 220, 235, 230]], [1, [242, 252, 255, 245]]],
  // Violet-blue to near white, so snow reads apart from sea ice and from pale ground.
  snow: [[0.1, [112, 108, 190, 130]], [0.5, [160, 166, 232, 200]], [1, [232, 234, 255, 240]]],
  // Bare sand through olive to deep forest.
  greenness: [[0.1, [196, 170, 112, 0]], [0.2, [196, 170, 112, 150]], [0.4, [156, 170, 70, 190]], [0.6, [74, 145, 62, 210]], [0.9, [8, 82, 52, 225]]],
};

/** The ramp's colour at a value; clear below its first stop. */
export function rampColour(stops: Stop[], value: number): Rgba {
  if (!(value >= stops[0][0])) return [0, 0, 0, 0];
  for (let i = 1; i < stops.length; i++) {
    const [to, b] = stops[i];
    if (value > to) continue;
    const [from, a] = stops[i - 1];
    const t = (value - from) / (to - from);
    return a.map((v, k) => Math.round(v + (b[k] - v) * t)) as Rgba;
  }
  return stops[stops.length - 1][1];
}

export const key = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b;

/** A GIBS colour table as pixel colour to value, from 0 to 1. Entries for missing data are left out. */
export function parseColourMap(xml: string): Map<number, number> {
  const found: [number, number][] = [];
  for (const [entry] of xml.matchAll(/<ColorMapEntry\b[^>]*>/g)) {
    const attr = (name: string) => entry.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
    const rgb = attr('rgb')?.split(',').map(Number);
    const value = Number(attr('value')?.match(/-?\d+(\.\d+)?/)?.[0] ?? NaN);
    if (!rgb || !Number.isFinite(value) || attr('nodata') === 'true') continue;
    found.push([key(rgb[0], rgb[1], rgb[2]), value]);
  }
  // Tables count in percent, in ten-thousandths or from 0 to 1.
  const top = Math.max(0, ...found.map(([, v]) => v));
  const scale = top > 1000 ? 10_000 : top > 1.5 ? 100 : 1;
  return new Map(found.map(([colour, v]) => [colour, v / scale]));
}

/**
 * Repaints a tile's pixels in place. Sea ice gets a bright line where it meets open water, and
 * snow a fine dot grain.
 */
export function repaint(pixels: Uint8ClampedArray, width: number, values: Map<number, number>, kind: NatureKind): void {
  const read = new Float32Array(pixels.length / 4).fill(NaN);
  for (let i = 0; i < read.length; i++) {
    const p = i * 4;
    // GIBS marks "no value" with clear pixels in some layers and with a colour in the table in others.
    const v = values.get(key(pixels[p], pixels[p + 1], pixels[p + 2]));
    if (v !== undefined) read[i] = v;
  }
  const edge = RAMPS['sea-ice'][0][0];
  for (let i = 0; i < read.length; i++) {
    const v = read[i];
    let colour = rampColour(RAMPS[kind], v);
    if (kind === 'sea-ice' && v >= edge) {
      const x = i % width;
      const water = [x > 0 ? i - 1 : i, x < width - 1 ? i + 1 : i, i - width, i + width].some(n => read[n] < edge);
      if (water) colour = [120, 245, 255, 255];
    }
    // A faint, staggered grain: every sixth row, shifted by half a step on alternate ones.
    const row = Math.floor(i / width);
    if (kind === 'snow' && colour[3] && row % 6 === 0 && (i + (row % 12 ? 3 : 0)) % 6 === 0) colour = colour.map(c => Math.round(c + (255 - c) * 0.45)) as Rgba;
    pixels.set(colour, i * 4);
  }
}

/** A ramp as a CSS gradient, for the key in the layer's row. */
export function gradient(stops: Stop[]): string {
  const [first, last] = [stops[0][0], stops[stops.length - 1][0]];
  return `linear-gradient(90deg, ${stops.map(([at, [r, g, b]]) => `rgb(${r},${g},${b}) ${Math.round(((at - first) / (last - first)) * 100)}%`).join(', ')})`;
}
