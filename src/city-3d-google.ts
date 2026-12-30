// Google Photorealistic 3D Tiles through Cesium ion, drawn by deck.gl, anywhere in the world.
//
// Nothing is requested until the 3D Buildings switch is on at city zoom. Each fresh load of the
// tileset counts against the ion allowance, so the layer is kept and only hidden afterwards.
//
// Needs VITE_CESIUM_ION_TOKEN. The token is visible to visitors: limit it to the site in ion.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { groundHeight } from './city-3d-ground';
import { make, setDeckLayers } from './deck-overlay';

const TOKEN = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined)?.trim();
/** Google Photorealistic 3D Tiles in Cesium ion's asset depot. */
const ASSET = 2275207;
/** Google's session lasts about three hours: after that the tileset is loaded afresh. */
const SESSION_MS = 3 * 60 * 60 * 1000 - 5 * 60 * 1000;
const LOAD_TIMEOUT_MS = 25_000;
/** Further than this from where the ground was last measured, it is measured again. */
const AREA_KM = 25;
/** New York's ground (m above the ellipsoid), used if the terrain cannot be read there. */
const NEW_YORK_M = -33;

type Point = { lng: number; lat: number };

const km = (a: Point, b: Point): number => {
  const east = ((((a.lng - b.lng + 540) % 360) + 360) % 360) - 180;
  return 111 * Math.hypot(east * Math.cos((a.lat * Math.PI) / 180), a.lat - b.lat);
};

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
  /** Where the ground was measured, and how far tiles there are moved to meet the map. */
  let area: Point | null = null;
  let lift = 0;
  /** Set while the ground is being measured: no tiles are fetched then, or they would sit wrong. */
  let measuring: Point | null = null;
  /** Whether this tileset has put any tile on the map yet. */
  let drawn = false;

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
    area = null;
    measuring = null;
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
      visible: visible && !measuring,
      // Under the camera icons, or the tiles would cover them.
      beforeId: (under = beneath()),
      loadOptions: {
        core: { fetch: { headers: { 'X-GOOG-API-KEY': source.key } } },
        // Less detail on small screens, to keep phones smooth.
        tileset: { maximumScreenSpaceError: window.innerWidth < 900 ? 28 : 18 },
      },
      onTilesetLoad: (loaded: Tileset) => {
        tileset = loaded;
        if (measuring) loaded.options.loadTiles = false;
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
        if (tile.content?.cartographicOrigin) tile.content.cartographicOrigin.z += lift;
        drawn = true;
        window.clearTimeout(timer);
        if (state === 'loading' && !measuring) {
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

  /** Measures the ground if the view has moved to another area. */
  function measure(): void {
    const { lng, lat } = map.getCenter();
    const here = { lng, lat };
    if (measuring ? km(measuring, here) < AREA_KM : area && km(area, here) < AREA_KM) return;
    measuring = here;
    state = 'loading';
    if (tileset) tileset.options.loadTiles = false;
    void draw(shown).catch(fail);
    const newYork = km(here, { lng: -73.98, lat: 40.7 }) < AREA_KM;
    groundHeight(TOKEN!, lng, lat, AbortSignal.timeout(LOAD_TIMEOUT_MS))
      .catch(error => {
        if (newYork) return NEW_YORK_M;
        throw error;
      })
      .then(
        height => {
          if (measuring !== here) return; // the view has moved on
          measuring = null;
          area = here;
          lift = -height;
          if (tileset) tileset.options.loadTiles = shown;
          if (drawn) state = 'ready';
          void draw(shown).catch(fail);
          changed();
        },
        error => {
          if (measuring === here) fail(error);
        },
      );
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
      const wasShown = shown;
      shown = true;
      measure();
      if (wasShown && !stale) return;
      credit.hidden = false;
      writeCredit();
      if (source && !stale) {
        if (tileset) tileset.options.loadTiles = !measuring;
        void draw(true).catch(fail);
        return;
      }
      state = 'loading';
      loadedAt = Date.now();
      source = null;
      tileset = null;
      drawn = false;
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
        area = null;
        measuring = null;
      }
    },
  };
}
