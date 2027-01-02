// The one deck.gl overlay on the map. MapLibreOverlay allows a single interleaved overlay per
// map, so every WeatherLayers GL drawing (radar, isotherms, isobars) hands its layers to this file.
// deck.gl is large, so it is only downloaded the first time something is drawn.
import type { IControl, Map as MapLibreMap } from 'maplibre-gl';

/** The deck.gl control, as far as this file uses it. */
type Overlay = IControl & {
  setProps(props: { layers: unknown[] }): void;
  pickObject(options: { x: number; y: number; radius?: number; unproject3D?: boolean }): { coordinate?: number[] } | null;
};
/** Any deck.gl layer class: its props are checked by WeatherLayers GL, not here. */
type LayerClass = new (props: never) => unknown;

export const make = (layer: LayerClass, props: Record<string, unknown>): unknown => new layer(props as never);

const owned = new Map<string, unknown[]>();
let overlay: Overlay | null = null;
/** Bottom to top: the filled maps go under the lines. */
const ORDER = ['city3d', 'madrid-traffic', 'cape', 'solar', 'humidity', 'radar', 'temperature', 'pressure'];

const apply = (): void => overlay?.setProps({ layers: ORDER.flatMap(name => owned.get(name) ?? []) });

/**
 * Replaces one owner's layers and leaves the others. An empty list removes them. `current` is
 * asked after deck.gl has loaded, so a layer switched off in the meantime is not drawn.
 */
export async function setDeckLayers(map: MapLibreMap, owner: string, layers: unknown[], current: () => boolean = () => true): Promise<void> {
  if (!layers.length && !overlay) {
    owned.delete(owner);
    return;
  }
  const { MapLibreOverlay } = await import('@deck.gl/maplibre');
  if (!current()) return;
  if (!overlay) {
    overlay = new MapLibreOverlay({ interleaved: true, layers: [] }) as unknown as Overlay;
    map.addControl(overlay);
  }
  owned.set(owner, layers);
  apply();
}

/** Lets one owner's layers be picked, or not. Picking costs time, so it is off until wanted. */
export function setDeckPickable(owner: string, pickable: boolean): void {
  const layers = owned.get(owner);
  if (!layers) return;
  owned.set(
    owner,
    layers.map(layer => (layer as { clone(props: { pickable: boolean }): unknown }).clone({ pickable })),
  );
  apply();
}

/** The [lng, lat, height] of what is drawn at a screen point, if it can be told. */
export function pickDeck(x: number, y: number): number[] | null {
  try {
    return overlay?.pickObject({ x, y, radius: 2, unproject3D: true })?.coordinate ?? null;
  } catch (error) {
    console.warn('[deck] pick', error);
    return null;
  }
}
