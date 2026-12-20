// The satellite "clouds only" key, and the tile protocol that serves every weather frame to MapLibre.
// Ported from Bilawal-gods-eye (src/layers/weather/infraredAlpha.js, infraredImage.js). The original
// filters whole images on a Cesium globe; here each 256 px tile is filtered as MapLibre asks for it.

export const INFRARED_ALPHA_T0 = 0.4;
export const INFRARED_ALPHA_T1 = 0.7;

// The cloud key for each brightest-channel byte, built once.
const CLOUD_KEY = new Float64Array(256);
for (let value = 0; value < 256; value++) {
  const linearMax = (value / 255) ** 2.2;
  const t = Math.max(0, Math.min(1, (linearMax - INFRARED_ALPHA_T0) / (INFRARED_ALPHA_T1 - INFRARED_ALPHA_T0)));
  CLOUD_KEY[value] = t * t * (3 - 2 * t);
}

// The table for the last strength asked for: every frame of a layer is keyed at the same strength.
let tableAmount = NaN;
const table = new Float64Array(256);

function scaleFor(amount: number): Float64Array {
  if (amount !== tableAmount) {
    for (let value = 0; value < 256; value++) table[value] = 1 - amount + CLOUD_KEY[value]! * amount;
    tableAmount = amount;
  }
  return table;
}

/** How much of the cloud key applies, 0-1, for a 0-100 strength; a strength that is not a number means 100. */
export function infraredAmount(strength: number | null | undefined): number {
  return typeof strength === 'number' && Number.isFinite(strength) ? Math.max(0, Math.min(100, strength)) / 100 : 1;
}

/**
 * Scales each pixel's alpha in place by a 256-entry table indexed by its brightest channel; RGB is
 * unchanged. `strength` is 0-100: 0 is the full image, 100 the cloud key.
 */
export function applyInfraredAlpha<T extends Uint8ClampedArray | Uint8Array>(pixels: T, strength = 100): T {
  const amount = infraredAmount(strength);
  if (amount === 0) return pixels;
  const scale = scaleFor(amount);
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]!;
    // A clear pixel stays clear, and a factor of 1 changes nothing.
    if (alpha === 0) continue;
    const factor = scale[Math.max(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!)]!;
    if (factor !== 1) pixels[i + 3] = alpha * factor;
  }
  return pixels;
}

export const WEATHER_PROTOCOL = 'weather';

type Canvas = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(width: number, height: number): Canvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** One tile's bytes with the cloud key applied, as a PNG. */
async function filterInfrared(bytes: ArrayBuffer, strength: number): Promise<ArrayBuffer> {
  if (infraredAmount(strength) === 0) return bytes;
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  try {
    const canvas = makeCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!context) return bytes;
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    applyInfraredAlpha(image.data, strength);
    context.putImageData(image, 0, 0);
    const blob = 'convertToBlob' in canvas ? await canvas.convertToBlob({ type: 'image/png' }) : await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'));
    return blob ? await blob.arrayBuffer() : bytes;
  } finally {
    bitmap.close();
  }
}

/**
 * The handler of `weather://tile?product=..&time=..&z=..&x=..&y=..[&ir=..]`. It asks the proxy for the tile
 * and, when `ir` is there, applies the cloud key to it.
 */
export async function weatherProtocolHandler(params: { url: string }, abort: AbortController): Promise<{ data: ArrayBuffer }> {
  const query = new URLSearchParams(params.url.slice(params.url.indexOf('?') + 1));
  const ir = query.get('ir');
  query.delete('ir');
  query.set('op', 'tile');
  const response = await fetch(`${window.location.origin}/api/weather?${query}`, { signal: abort.signal });
  if (!response.ok) throw new Error(`Weather tile HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  return { data: ir === null ? bytes : await filterInfrared(bytes, Number(ir)) };
}
