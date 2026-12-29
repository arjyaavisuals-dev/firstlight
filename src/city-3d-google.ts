// Google Photorealistic 3D Tiles through Cesium ion, drawn by deck.gl, for New York City only.
//
// Nothing is requested until the 3D Buildings switch is on over New York. Each fresh load of the
// tileset counts against the ion allowance, so the layer is kept and only hidden afterwards.
//
// Needs VITE_CESIUM_ION_TOKEN. The token is visible to visitors: limit it to the site in ion.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { make, setDeckLayers } from './deck-overlay';

const TOKEN = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined)?.trim();
/** Google Photorealistic 3D Tiles in Cesium ion's asset depot. */
const ASSET = 2275207;
/** Google's session lasts about three hours: after that the tileset is loaded afresh. */
const SESSION_MS = 3 * 60 * 60 * 1000 - 5 * 60 * 1000;
const LOAD_TIMEOUT_MS = 25_000;
/**
 * Google's heights are above the WGS84 ellipsoid, and the map's ground is at sea level. In New York
 * the sea is about 33 m below the ellipsoid, so the tiles are raised by that much.
 */
const LIFT_M = 33;

export const inNewYork = ({ lng, lat }: { lng: number; lat: number }): boolean =>
  lat > 40.49 && lat < 40.93 && lng > -74.27 && lng < -73.68;

export type PhotoState = 'off' | 'loading' | 'ready' | 'failed';

type Tile = { content?: { cartographicOrigin?: { z: number }; gltf?: { asset?: { copyright?: string } } } };
type Tileset = { options: { loadTiles?: boolean; onTraversalComplete?: (tiles: Tile[]) => Tile[] } };

export function photorealCity(map: MapLibreMap, changed: () => void) {
  let state: PhotoState = 'off';
  let shown = false;
  let loadedAt = 0;
  let source: { url: string; key: string } | null = null;
  let tileset: Tileset | null = null;
  let timer = 0;
  /** The map layer the city was last drawn beneath. */
  let under: string | undefined;
  const beneath = () => (map.getLayer('cameras-icon') ? 'cameras-icon' : undefined);

  const credit = document.createElement('div');
  credit.className = 'city-3d-credit';
  credit.style.cssText =
    'position:absolute;right:8px;bottom:calc(var(--credit-h, 14px) + 8px);z-index:2;max-width:60%;text-align:right;pointer-events:none;' +
    'font:11px/1.35 Arial,sans-serif;color:#fff;text-shadow:0 0 3px #000,0 0 2px #000;';
  credit.hidden = true;
  map.getContainer().append(credit);
  let data = '';
  const writeCredit = () => {
    credit.textContent = `Google · Cesium ion${data ? ` · ${data}` : ''}`;
  };

  function fail(reason: unknown): void {
    if (state === 'failed') return;
    console.warn('[city-3d] photorealistic tiles unavailable:', reason);
    window.clearTimeout(timer);
    state = 'failed';
    shown = false;
    source = null;
    tileset = null;
    credit.hidden = true;
    void setDeckLayers(map, 'city3d', []);
    changed();
  }

  async function draw(visible: boolean): Promise<void> {
    if (!source) return;
    const { Tile3DLayer } = await import('@deck.gl/geo-layers');
    if (!source) return;
    const city = make(Tile3DLayer as never, {
      id: `city-3d-${loadedAt}`,
      data: source.url,
      visible,
      // Under the camera icons, or the tiles would cover them.
      beforeId: (under = beneath()),
      loadOptions: {
        core: { fetch: { headers: { 'X-GOOG-API-KEY': source.key } } },
        // Less detail on small screens, to keep phones smooth.
        tileset: { maximumScreenSpaceError: window.innerWidth < 900 ? 28 : 18 },
      },
      onTilesetLoad: (loaded: Tileset) => {
        tileset = loaded;
        loaded.options.onTraversalComplete = tiles => {
          const names = new Set<string>();
          for (const tile of tiles)
            for (const name of tile.content?.gltf?.asset?.copyright?.split(';') ?? []) if (name.trim()) names.add(name.trim());
          const next = [...names].join(', ');
          if (next && next !== data) {
            data = next;
            writeCredit();
          }
          return tiles;
        };
      },
      onTileLoad: (tile: Tile) => {
        if (tile.content?.cartographicOrigin) tile.content.cartographicOrigin.z += LIFT_M;
        if (state === 'loading') {
          window.clearTimeout(timer);
          state = 'ready';
          changed();
        }
      },
      onError: (error: unknown) => {
        fail(error);
        return true;
      },
      _subLayerProps: { scenegraph: { _lighting: 'flat' } },
    });
    await setDeckLayers(map, 'city3d', [city]);
  }

  /** Asks ion where the tiles are and with which key. */
  async function endpoint(): Promise<{ url: string; key: string }> {
    const res = await fetch(`https://api.cesium.com/v1/assets/${ASSET}/endpoint?access_token=${encodeURIComponent(TOKEN!)}`, {
      signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`ion ${res.status}`);
    const body = (await res.json()) as { options?: { url?: string } };
    if (!body.options?.url) throw new Error('ion gave no tileset address');
    const url = new URL(body.options.url);
    const key = url.searchParams.get('key');
    if (!key) throw new Error('ion gave no key');
    url.searchParams.delete('key');
    return { url: url.href, key };
  }

  // The camera layers can arrive after the city, and come back after a change of look.
  map.on('idle', () => {
    if (shown && source && beneath() !== under) void draw(true).catch(fail);
  });

  return {
    available: Boolean(TOKEN),
    state: () => state,

    /** Shows the city, loading it if this is the first time or the session has run out. */
    show(): void {
      if (!TOKEN || state === 'failed') return;
      const stale = loadedAt > 0 && Date.now() - loadedAt > SESSION_MS;
      if (shown && !stale) return;
      shown = true;
      credit.hidden = false;
      writeCredit();
      if (source && !stale) {
        if (tileset) tileset.options.loadTiles = true;
        void draw(true).catch(fail);
        return;
      }
      state = 'loading';
      loadedAt = Date.now();
      source = null;
      tileset = null;
      timer = window.setTimeout(() => {
        if (shown) fail('timed out');
      }, LOAD_TIMEOUT_MS);
      endpoint().then(found => {
        source = found;
        return draw(shown);
      }, fail).catch(fail);
    },

    /** Takes the city off the screen but keeps it, so showing it again is not a new load. */
    hide(): void {
      if (!shown) return;
      shown = false;
      credit.hidden = true;
      if (tileset) tileset.options.loadTiles = false;
      void draw(false).catch(fail);
    },

    /** Lets the next switch-on try again after a failure. */
    retry(): void {
      if (state === 'failed') {
        state = 'off';
        loadedAt = 0;
      }
    },
  };
}
