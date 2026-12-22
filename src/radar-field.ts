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
