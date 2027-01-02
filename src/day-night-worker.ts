// Makes the day and night tiles off the main thread, so that shading one never holds up a frame
// and none waits its turn: a waiting tile keeps a place in MapLibre's download queue, which the
// ground's own tiles need.
import { hasNight, shadeTile, TILE } from './day-night-shade';

export type ToShader = { id: number; z: number; x: number; y: number; time: number; url: string } | { id: number; cancel: true };
export type FromShader = { id: number; image: ImageBitmap } | { id: number; error: string };

const running = new Map<number, AbortController>();
const canvas = new OffscreenCanvas(TILE, TILE);
const pen = canvas.getContext('2d', { willReadFrequently: true })!;

async function make({ z, x, y, time, url }: { z: number; x: number; y: number; time: number; url: string }, signal: AbortSignal): Promise<ImageBitmap> {
  // A tile in full daylight is clear, and asks for no lights.
  if (!hasNight(z, x, y, time)) {
    pen.clearRect(0, 0, TILE, TILE);
    return canvas.transferToImageBitmap();
  }
  let picture: ImageBitmap | null = null;
  try {
    const res = await fetch(url, { signal });
    if (res.ok) picture = await createImageBitmap(await res.blob());
  } catch (e) {
    if (signal.aborted) throw e;
  }
  // From here to the end nothing waits, so one canvas serves every tile.
  pen.clearRect(0, 0, TILE, TILE);
  let lights: Uint8ClampedArray | null = null;
  if (picture) {
    pen.drawImage(picture, 0, 0, TILE, TILE);
    picture.close();
    lights = pen.getImageData(0, 0, TILE, TILE).data;
  }
  pen.putImageData(new ImageData(shadeTile(z, x, y, time, lights), TILE, TILE), 0, 0);
  return canvas.transferToImageBitmap();
}

self.onmessage = async ({ data }: MessageEvent<ToShader>) => {
  if ('cancel' in data) {
    running.get(data.id)?.abort();
    return;
  }
  const abort = new AbortController();
  running.set(data.id, abort);
  try {
    const image = await make(data, abort.signal);
    postMessage({ id: data.id, image } satisfies FromShader, { transfer: [image] });
  } catch (e) {
    postMessage({ id: data.id, error: String(e) } satisfies FromShader);
  } finally {
    running.delete(data.id);
  }
};
