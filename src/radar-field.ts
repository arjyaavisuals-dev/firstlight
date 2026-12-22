// Reads the radar grid that api/temperature.ts serves.
import type { Bounds } from './temperature-contours';

export type ByteField = { image: { data: Uint8Array; width: number; height: number }; bounds: Bounds };

/** The field from the server's answer, or null if the headers and the bytes do not add up. */
export function readRadar(buffer: ArrayBuffer, headers: { get(name: string): string | null }): ByteField | null {
  const width = Number(headers.get('X-Grid-Width'));
  const height = Number(headers.get('X-Grid-Height'));
  const bounds = (headers.get('X-Grid-Bounds') ?? '').split(',').map(Number);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) return null;
  if (bounds.length !== 4 || !bounds.every(Number.isFinite) || buffer.byteLength !== width * height) return null;
  return { image: { data: new Uint8Array(buffer), width, height }, bounds: bounds as Bounds };
}

/** The bytes as served are gzipped. */
export async function unzip(packed: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/**
 * Which two frames to blend for a moment, and how far from the first to the second. `times` are the
 * frames' times in order, `have` says which are loaded; a missing one is replaced by the nearest
 * loaded frame before it. Null if there is none.
 */
export function blendAt(times: number[], have: (i: number) => boolean, moment: number): { from: number; to: number; weight: number } | null {
  let from = -1;
  for (let i = 0; i < times.length && times[i]! <= moment; i++) if (have(i)) from = i;
  if (from < 0) return null;
  const to = from + 1;
  if (to >= times.length || !have(to) || moment <= times[from]!) return { from, to: from, weight: 0 };
  return { from, to, weight: (moment - times[from]!) / (times[to]! - times[from]!) };
}
