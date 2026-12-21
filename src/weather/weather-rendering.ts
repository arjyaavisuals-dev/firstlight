// Draws weather frames on the map. The original (Bilawal-gods-eye, src/layers/weather/rendering.js and
// shellRendering.js) drapes whole images on a Cesium globe; here each frame is a raster source of
// `weather://` tiles and a raster layer. A frame is added with no opacity so its tiles load, shown when they
// are in, and the frame it replaces is taken off then, so the picture never blinks.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { CLOUDS_LAYER } from '../live-clouds';
import { weatherTileUrl, type WeatherSnapshot } from './weather-source';

const LOAD_TIMEOUT_MS = 20_000;
/** Frames kept at once: the one shown, the one before it going out, and the next one loading. */
const MAX_FRAMES = 4;

export type RenderingDiagnostics = { time: string | null; loading: boolean; error: string | null };

export type WeatherRendering = {
  setFrame(manifest: WeatherSnapshot, time: string, options?: { signal?: AbortSignal; infrared?: number }): Promise<boolean>;
  prefetch(manifest: WeatherSnapshot, time: string, options?: { infrared?: number }): Promise<void>;
  cancelPrefetch(): void;
  clear(): void;
  rehome(): void;
  setAlpha(alpha: number): void;
  setHidden(hidden: boolean): void;
  updateSnapshot(snapshot: WeatherSnapshot): void;
  getDiagnostics(): RenderingDiagnostics;
  destroy(): void;
};

type Frame = {
  key: string;
  time: string;
  product: WeatherSnapshot['product'];
  infrared: number | undefined;
  id: string;
  state: 'loading' | 'loaded' | 'error';
  removed: boolean;
};

let counter = 0;

/** Under the clouds, which hang above; else under the place names. */
function beneath(map: MapLibreMap): string | undefined {
  if (map.getLayer(CLOUDS_LAYER)) return CLOUDS_LAYER;
  const label = map.getStyle()?.layers.find(layer => layer.type === 'symbol')?.id;
  return label ?? (map.getLayer('wind-streamlines') ? 'wind-streamlines' : undefined);
}

export function createWeatherRendering({ map, id, onChange }: { map: MapLibreMap; id: string; onChange: () => void }): WeatherRendering {
  const frames = new Map<string, Frame>();
  const prefetched = new Set<string>();
  let shown: Frame | null = null;
  let alpha = 0.5;
  let hidden = false;
  let error: string | null = null;
  let credit = '';

  const opacityOf = (frame: Frame) => (frame === shown && !hidden ? alpha : 0);

  function paint(frame: Frame): void {
    try {
      if (map.getLayer(frame.id)) map.setPaintProperty(frame.id, 'raster-opacity', Math.round(opacityOf(frame) * 1000) / 1000);
    } catch {
      /* the style is being replaced */
    }
  }

  function drop(frame: Frame): void {
    frame.removed = true;
    try {
      if (map.getLayer(frame.id)) map.removeLayer(frame.id);
      if (map.getSource(frame.id)) map.removeSource(frame.id);
    } catch {
      /* the map is already gone */
    }
    frames.delete(frame.key);
    prefetched.delete(frame.key);
    if (shown === frame) shown = null;
  }

  function ensure(manifest: WeatherSnapshot, time: string, infrared: number | undefined): Frame | null {
    const key = `${manifest.product}|${time}|${infrared ?? '-'}`;
    const known = frames.get(key);
    if (known) return known;
    try {
      if (!map.getStyle()) return null;
      const frame: Frame = { key, time, product: manifest.product, infrared, id: `weather-${id}-${++counter}`, state: 'loading', removed: false };
      map.addSource(frame.id, { type: 'raster', tileSize: manifest.tileSize, maxzoom: manifest.maxLevel, tiles: [weatherTileUrl(manifest.product, time, infrared)], attribution: credit });
      map.addLayer(
        { id: frame.id, type: 'raster', source: frame.id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 0, delay: 0 } } },
        beneath(map),
      );
      frames.set(key, frame);
      // Too many frames: the oldest that is neither shown nor on its way goes.
      for (const old of [...frames.values()]) {
        if (frames.size <= MAX_FRAMES) break;
        if (old !== frame && old !== shown && !prefetched.has(old.key)) drop(old);
      }
      return frame;
    } catch {
      /* the style is not ready; style.load tries again */
      return null;
    }
  }

  /** Whether a frame's tiles are in, with the map having drawn it at least once. */
  function whenLoaded(frame: Frame, signal?: AbortSignal): Promise<boolean> {
    if (frame.state === 'loaded') return Promise.resolve(true);
    return new Promise<boolean>(resolve => {
      let seenRender = false;
      let settled = false;
      let timer = 0;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        map.off('render', onRender);
        map.off('sourcedata', onData);
        map.off('idle', check);
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (ok) frame.state = 'loaded';
        resolve(ok);
      };
      const check = () => {
        if (frame.removed) finish(false);
        else if (seenRender && map.getSource(frame.id) && map.isSourceLoaded(frame.id)) finish(true);
      };
      const onRender = () => {
        seenRender = true;
        check();
      };
      const onData = (event: { sourceId?: string }) => {
        if (event.sourceId === frame.id) check();
      };
      const onAbort = () => finish(false);
      timer = window.setTimeout(() => {
        frame.state = 'error';
        finish(false);
      }, LOAD_TIMEOUT_MS);
      if (signal?.aborted) return finish(false);
      map.on('render', onRender);
      map.on('sourcedata', onData);
      map.on('idle', check);
      signal?.addEventListener('abort', onAbort, { once: true });
      map.triggerRepaint();
    });
  }

  function activate(frame: Frame): void {
    const before = shown;
    shown = frame;
    prefetched.delete(frame.key);
    paint(frame);
    if (before && before !== frame) {
      paint(before);
      drop(before);
    }
  }

  return {
    async setFrame(manifest, time, { signal, infrared } = {}) {
      const frame = ensure(manifest, time, infrared);
      if (!frame) {
        error = 'Weather imagery unavailable';
        onChange();
        return false;
      }
      if (shown === frame) {
        paint(frame);
        return true;
      }
      const ok = await whenLoaded(frame, signal);
      if (signal?.aborted) return false;
      if (!ok) {
        error = frame.removed ? error : 'Frame unavailable; previous observation retained';
        if (shown !== frame && !prefetched.has(frame.key)) drop(frame);
        onChange();
        return false;
      }
      error = null;
      activate(frame);
      onChange();
      return true;
    },
    async prefetch(manifest, time, { infrared } = {}) {
      const frame = ensure(manifest, time, infrared);
      if (!frame || frame === shown) return;
      prefetched.add(frame.key);
      await whenLoaded(frame);
    },
    cancelPrefetch() {
      for (const key of [...prefetched]) {
        const frame = frames.get(key);
        if (frame && frame !== shown) drop(frame);
      }
      prefetched.clear();
    },
    clear() {
      for (const frame of [...frames.values()]) drop(frame);
      shown = null;
      error = null;
    },
    /** A new look wipes the map's layers: put the shown frame back. */
    rehome() {
      const was = shown;
      for (const frame of frames.values()) frame.removed = true;
      frames.clear();
      prefetched.clear();
      shown = null;
      if (!was) return;
      try {
        if (!map.getStyle()) return;
        // It was on screen, so it counts as loaded: its tiles come in again as the map asks, and a frame left
        // "loading" would keep the panel saying so.
        const frame: Frame = { ...was, id: `weather-${id}-${++counter}`, state: 'loaded', removed: false };
        map.addSource(frame.id, { type: 'raster', tileSize: 256, maxzoom: 8, tiles: [weatherTileUrl(frame.product, frame.time, frame.infrared)], attribution: credit });
        map.addLayer(
          { id: frame.id, type: 'raster', source: frame.id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 0, delay: 0 } } },
          beneath(map),
        );
        frames.set(frame.key, frame);
        shown = frame;
        paint(frame);
      } catch {
        /* the style is not ready */
      }
    },
    setAlpha(next) {
      alpha = next;
      if (shown) paint(shown);
    },
    setHidden(next) {
      hidden = next;
      if (shown) paint(shown);
    },
    updateSnapshot(snapshot) {
      credit = snapshot.attribution ? `Weather: ${snapshot.attribution}` : '';
    },
    getDiagnostics() {
      return { time: shown?.time ?? null, loading: [...frames.values()].some(frame => frame.state === 'loading'), error };
    },
    destroy() {
      for (const frame of [...frames.values()]) drop(frame);
      shown = null;
    },
  };
}
