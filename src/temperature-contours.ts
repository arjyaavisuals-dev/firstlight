// The temperature isotherms: lines of equal temperature drawn over the field by
// WeatherLayers GL (https://github.com/weatherlayers/weatherlayers-gl, MPL-2.0), a set of
// deck.gl layers. deck.gl shares the map's own WebGL context (interleaved), so the lines
// sit in the style's layer order and follow the globe and the flat map alike.
//
// The field is the same GFS grid the tiles are painted from, fetched whole from
// /api/temperature?format=data as raw 32-bit floats (degrees C), so the lines are exact and
// not stepped by an 8-bit picture. deck.gl and WeatherLayers are large, so they are only
// downloaded the first time the lines are wanted.
import type { IControl, Map as MapLibreMap } from 'maplibre-gl';

export type Bounds = [west: number, south: number, east: number, north: number];

/** One image of the field, in the shape WeatherLayers GL takes: rows north to south, one float a pixel. */
export type Field = {
  image: { data: Float32Array; width: number; height: number };
  bounds: Bounds;
};

const FIELD_URL = '/api/temperature?format=data';
const LOAD_TIMEOUT_MS = 75_000;

/** Degrees C between lines, and between the heavier ones. */
export const MINOR_C = 5;
export const MAJOR_C = 10;
/** A line at every multiple of this is, in practice, a line at 0 degrees C alone: the freezing line. */
const FREEZING_INTERVAL = 1000;

/**
 * The field from the server's answer, or null if it does not add up (the headers are missing or
 * odd, or the bytes are not one float for every pixel).
 */
export function readField(buffer: ArrayBuffer, headers: { get(name: string): string | null }): Field | null {
  const width = Number(headers.get('X-Grid-Width'));
  const height = Number(headers.get('X-Grid-Height'));
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) return null;
  const bounds = (headers.get('X-Grid-Bounds') ?? '').split(',').map(Number);
  if (bounds.length !== 4 || !bounds.every(Number.isFinite)) return null;
  if (buffer.byteLength !== width * height * 4) return null;
  return { image: { data: new Float32Array(buffer), width, height }, bounds: bounds as Bounds };
}

export interface Contours {
  /** Draws the lines for this hour's field, fetching it first if it is not already here. */
  show(stamp: number): void;
  hide(): void;
  /** Draws them again, after a new look has wiped the style's layers. */
  restore(): void;
}

/** The deck.gl control, as far as this file uses it. */
type Overlay = IControl & { setProps(props: { layers: unknown[] }): void };
/** Any deck.gl layer class: its props are checked by WeatherLayers GL, not here. */
type LayerClass = new (props: never) => unknown;
const make = (layer: LayerClass, props: Record<string, unknown>): unknown => new layer(props as never);

/**
 * `beforeId` says which style layer the lines go under (the place names, say); it is asked
 * each time they are drawn, as the style can change.
 */
export function createContours(map: MapLibreMap, beforeId: () => string | undefined): Contours {
  let wanted = false;
  let field: Field | null = null;
  let fieldStamp = NaN;
  /** Bumped by every load and by hiding, so an answer to an older request is ignored. */
  let turn = 0;
  let overlay: Overlay | null = null;

  async function draw(): Promise<void> {
    if (!wanted || !field) return;
    const mine = turn;
    const [{ MapLibreOverlay }, WeatherLayers] = await Promise.all([import('@deck.gl/maplibre'), import('weatherlayers-gl')]);
    if (!wanted || mine !== turn || !field) return;
    if (!overlay) {
      overlay = new MapLibreOverlay({ interleaved: true, layers: [] }) as unknown as Overlay;
      map.addControl(overlay);
    }
    const data = { image: field.image, bounds: field.bounds };
    const before = beforeId();
    const place = before ? { beforeId: before } : {};
    // Layers cannot be reused: they are made again each time.
    overlay.setProps({
      layers: [
        make(WeatherLayers.ContourLayer, {
          id: 'temperature-isotherms',
          ...data,
          ...place,
          interval: MINOR_C,
          majorInterval: MAJOR_C,
          width: 1.2,
          color: [255, 255, 255],
          opacity: 0.8,
        }),
        make(WeatherLayers.ContourLayer, {
          id: 'temperature-freezing',
          ...data,
          ...place,
          interval: FREEZING_INTERVAL,
          width: 2.5,
          color: [8, 32, 64],
          opacity: 0.9,
        }),
      ],
    });
  }

  async function load(stamp: number): Promise<void> {
    const mine = ++turn;
    try {
      const res = await fetch(`${FIELD_URL}&k=${stamp}`, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
      if (!res.ok) throw new Error(String(res.status));
      const next = readField(await res.arrayBuffer(), res.headers);
      if (!next) throw new Error('unexpected field');
      if (mine !== turn || !wanted) return;
      field = next;
      fieldStamp = stamp;
      await draw();
    } catch (e) {
      // The field and its colours carry on without the lines.
      console.warn('[temperature] isotherms', e);
    }
  }

  return {
    show(stamp) {
      wanted = true;
      if (field && fieldStamp === stamp) void draw();
      else void load(stamp);
    },
    hide() {
      wanted = false;
      turn++;
      overlay?.setProps({ layers: [] });
    },
    restore() {
      void draw();
    },
  };
}
