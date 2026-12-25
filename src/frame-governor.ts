// Keeps the 3D view moving on slower devices: when frames arrive too slowly, the map is drawn at a
// lower resolution, and sharpened again when there is room. Devices that keep up are never touched.
// The resolution is put back when the view closes.
import type { Map as MapLibreMap } from 'maplibre-gl';

/** Below this many frames a second the resolution drops. A little above 30, to have some margin. */
const LOW_FPS = 33;
/** Above this, for a while, it rises again. */
const HIGH_FPS = 55;
const WINDOW_MS = 2000;
/** Opening the view reloads the style and flies in: those frames say nothing about the device. */
const SETTLE_MS = 4000;
/** A gap this long is a hidden tab or a single stall, not the frame rate. */
const STALL_MS = 500;
const GOOD_WINDOWS = 4;
const STEP = 0.8;
/** Never fewer drawn pixels per screen pixel than this. */
const MIN_RATIO = 0.65;

export function addFrameGovernor(map: MapLibreMap, isOpen: () => boolean): void {
  let raf = 0;
  let last = 0;
  let from = 0;
  let total = 0;
  let count = 0;
  let good = 0;
  let ratio = 0;
  let full = 0;
  /** The sharpest ratio still worth trying: one that proved too slow is not tried again. */
  let ceiling = 0;

  const apply = (next: number) => {
    if (next === ratio) return;
    ratio = next;
    map.setPixelRatio(next);
  };

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const gap = last ? now - last : 0;
    last = now;
    if (now < from || gap <= 0 || gap > STALL_MS) return;
    total += gap;
    count++;
    if (total < WINDOW_MS) return;
    const fps = (count * 1000) / total;
    total = 0;
    count = 0;
    if (fps < LOW_FPS) {
      good = 0;
      const lower = Math.max(Math.min(MIN_RATIO, full), ratio * STEP);
      if (lower < ratio) {
        ceiling = lower;
        apply(lower);
      }
    } else if (fps > HIGH_FPS && ++good >= GOOD_WINDOWS) {
      good = 0;
      apply(Math.min(ceiling, ratio / STEP));
    }
  };

  window.addEventListener('plane-3d-look', () => {
    if (isOpen()) {
      if (raf) return;
      full = ratio = ceiling = map.getPixelRatio();
      last = total = count = good = 0;
      from = performance.now() + SETTLE_MS;
      raf = requestAnimationFrame(tick);
    } else if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      apply(full);
    }
  });
}
