// Google Photorealistic 3D Tiles through Cesium ion, drawn by deck.gl, anywhere in the world.
//
// Nothing is requested until the 3D Buildings switch is on at city zoom. Each fresh load of the
// tileset counts against the ion allowance, so the layer is kept and only hidden afterwards.
//
// Needs a Cesium ion token: the viewer's own from the settings card, or else VITE_CESIUM_ION_TOKEN.
// The latter is visible to visitors: limit it to the site in ion.
// Outside the cities in KNOWN_GROUND it also needs access to Cesium World Terrain (asset 1).
import type { Map as MapLibreMap } from 'maplibre-gl';
import { groundHeight } from './city-3d-ground';
import { make, setDeckLayers } from './deck-overlay';
import { userKey } from './user-keys';

const TOKEN = userKey('cesium') || (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined)?.trim();
/** Google Photorealistic 3D Tiles in Cesium ion's asset depot. */
const ASSET = 2275207;
/** Google's session lasts about three hours: after that the tileset is loaded afresh. */
const SESSION_MS = 3 * 60 * 60 * 1000 - 5 * 60 * 1000;
const LOAD_TIMEOUT_MS = 25_000;
/** Further than this from where the ground was last measured, it is measured again. */
const AREA_KM = 25;
/**
 * Approximate ground of major cities, in metres above the ellipsoid: [lng, lat, height].
 * These need no terrain request.
 */
const KNOWN_GROUND: [number, number, number][] = [
  [-73.98, 40.7, -33], // New York
  [-122.42, 37.77, -32], // San Francisco
  [-71.06, 42.36, -28], // Boston
  [-77.04, 38.9, -28], // Washington
  [-80.19, 25.77, -25], // Miami
  [-87.63, 41.88, 146], // Chicago
  [-122.33, 47.61, -15], // Seattle
  [-118.25, 34.05, 50], // Los Angeles
  [-115.14, 36.17, 580], // Las Vegas
  [-119.81, 39.53, 1347], // Reno
  [-0.12, 51.51, 55], // London
  [2.35, 48.86, 80], // Paris
  [139.76, 35.68, 40], // Tokyo
  [126.98, 37.57, 45], // Seoul
  [129.06, 35.16, 33], // Busan
  [128.6, 35.87, 67], // Daegu
  [18.65, 54.35, 34], // Gdansk
];
/**
 * Detail, as the error allowed on screen in pixels: lower is sharper and slower. A city is first
 * drawn roughly, then sharpened in steps, so there is something to see long before it is complete.
 */
const FIRST_PASS = 64;
/** Touch screens pack more pixels into each of these, so they need a lower figure to look as good. */
const touch = () => window.matchMedia('(pointer: coarse)').matches;
/** Where the tiles and their decoders come from: connected to early, to save time on the first load. */
const HOSTS = ['https://api.cesium.com', 'https://assets.ion.cesium.com', 'https://tile.googleapis.com', 'https://unpkg.com', 'https://www.gstatic.com'];

type Point = { lng: number; lat: number };

const km = (a: Point, b: Point): number => {
  const east = ((((a.lng - b.lng + 540) % 360) + 360) % 360) - 180;
  return 111 * Math.hypot(east * Math.cos((a.lat * Math.PI) / 180), a.lat - b.lat);
};

export type PhotoState = 'off' | 'loading' | 'ready' | 'failed';

type Tile = { content?: { cartographicOrigin?: { z: number }; gltf?: { asset?: { copyright?: string } } } };
type Tileset = {
  /** The detail the loader is working to now. */
  memoryAdjustedScreenSpaceError: number;
  isLoaded(): boolean;
  options: { maximumScreenSpaceError: number; loadTiles?: boolean; onTraversalComplete?: (tiles: Tile[]) => Tile[] };
  selectTiles(viewports: unknown[] | null): Promise<number>;
};

let connected = false;
function preconnect(): void {
  if (connected) return;
  connected = true;
  for (const href of HOSTS) {
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = href;
    link.crossOrigin = 'anonymous';
    document.head.append(link);
  }
}

/**
 * With no views given, the loader is calling itself to see whether newly loaded tiles have been
 * drawn, and it does so again at once until they have. Nothing is drawn between frames, so those
 * checks wait for the next one and leave the time to the map. Calls with views are not held back.
 */
function oncePerFrame(select: Tileset['selectTiles']): Tileset['selectTiles'] {
  let next: Promise<number> | null = null;
  return viewports => {
    if (viewports) return select(viewports);
    next ??= new Promise((resolve, reject) =>
      requestAnimationFrame(() => {
        next = null;
        select(null).then(resolve, reject);
      }),
    );
    return next;
  };
}

export function photorealCity(map: MapLibreMap, changed: () => void) {
  let state: PhotoState = 'off';
  let shown = false;
  let loadedAt = 0;
  let source: { url: string; key: string } | null = null;
  let tileset: Tileset | null = null;
  let timer = 0;
  /** The map layer the city was last drawn beneath. */
  let under: string | undefined;
  /** The lowest of the markers on the map: the city goes under it, or the tiles would cover them. */
  const beneath = () => map.getLayersOrder().find(id => id === 'cameras-icon' || id === 'spain-roads' || id === 'spain-trains');
  /** Where the ground was measured, and how far tiles there are moved to meet the map. */
  let area: Point | null = null;
  let lift = 0;
  /** Set while the ground is being measured: no tiles are fetched then, or they would sit wrong. */
  let measuring: Point | null = null;
  /** Whether this tileset has put any tile on the map yet. */
  let drawn = false;
  let settling = 0;
  /** The views deck.gl last drew the city in. */
  const views = new Map<string, unknown>();
  /** Tile3DLayer, extended to remember those views. */
  let CityLayer: unknown = null;

  const credit = document.createElement('div');
  credit.className = 'city-3d-credit';
  credit.style.cssText =
    'position:absolute;left:8px;bottom:calc(var(--credit-h, 14px) + 8px);z-index:2;max-width:min(360px,60%);text-align:left;pointer-events:none;' +
    'font:11px/1.35 Arial,sans-serif;color:#fff;text-shadow:0 0 3px #000,0 0 2px #000;';
  credit.hidden = true;
  map.getContainer().append(credit);
  let data = '';
  /** The same names in a fixed order: the credit is rewritten only when this changes. */
  let listed = '';
  /** Each tile's credits, read once: they are asked for on every pass over every tile in view. */
  const credits = new WeakMap<object, string[]>();
  const creditsOf = (tile: Tile): string[] => {
    const content = tile.content;
    if (!content) return [];
    let names = credits.get(content);
    if (!names) {
      names = (content.gltf?.asset?.copyright?.split(';') ?? []).map(name => name.trim()).filter(Boolean);
      credits.set(content, names);
    }
    return names;
  };
  const writeCredit = () => {
    credit.textContent = `Google · Cesium ion${data ? ` · ${data}` : ''}`;
  };

  /** Once everything asked for has arrived, asks for the next, finer step. */
  function sharpen(): void {
    if (!tileset || !shown || measuring) return;
    const target = tileset.options.maximumScreenSpaceError;
    const now = tileset.memoryAdjustedScreenSpaceError;
    if (now <= target || !tileset.isLoaded()) return;
    tileset.memoryAdjustedScreenSpaceError = Math.max(target, now / 2);
    wake();
  }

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

  /**
   * The tiles are drawn moved by `lift`, but are chosen by where they really are. So the camera
   * that chooses them is moved the other way, or from the street the ones underfoot are dropped.
   */
  const real = (view: any): unknown => {
    const { id, x, y, width, height, longitude, latitude, zoom, pitch, bearing, projectionMatrix } = view;
    const above = view.unprojectPosition(view.center)[2];
    return new view.constructor({ id, x, y, width, height, longitude, latitude, zoom, pitch, bearing, projectionMatrix, position: [0, 0, above - lift] });
  };

  /**
   * deck.gl only looks for tiles when the camera moves. After a pause (measuring the ground, or the
   * city being hidden) a still map would never ask for them, so they are asked for here.
   */
  function wake(): void {
    if (!shown || measuring || !tileset) return;
    tileset.options.loadTiles = true;
    void tileset.selectTiles(views.size ? [...views.values()] : null).catch(fail);
    map.triggerRepaint();
  }

  async function draw(visible: boolean): Promise<void> {
    if (!source) return;
    const { Tile3DLayer } = await import('@deck.gl/geo-layers');
    if (!source) return;
    CityLayer ??= class extends (Tile3DLayer as any) {
      static layerName = 'CityTile3DLayer';
      activateViewport(viewport: { id: string }): void {
        views.set(viewport.id, viewport);
        super.activateViewport(viewport);
      }
    };
    // Phones have less memory to keep tiles in.
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    const city = make(CityLayer as never, {
      id: `city-3d-${loadedAt}`,
      data: source.url,
      visible: visible && !measuring,
      // Under the camera icons and Spain's trains and incidents.
      beforeId: (under = beneath()),
      loadOptions: {
        core: { fetch: { headers: { 'X-GOOG-API-KEY': source.key } } },
        tileset: {
          maximumScreenSpaceError: touch() ? 16 : 20,
          // In MB. The default (32) drops tiles that are soon needed again.
          maximumMemoryUsage: small ? 256 : 384,
        },
      },
      onTilesetLoad: (loaded: Tileset) => {
        tileset = loaded;
        loaded.memoryAdjustedScreenSpaceError = FIRST_PASS;
        const select = loaded.selectTiles.bind(loaded);
        loaded.selectTiles = oncePerFrame(viewports => select(viewports && viewports.map(real)));
        if (measuring) loaded.options.loadTiles = false;
        loaded.options.onTraversalComplete = tiles => {
          const names = new Set<string>();
          for (const tile of tiles) for (const name of creditsOf(tile)) names.add(name);
          const key = [...names].sort().join(', ');
          if (key && key !== listed) {
            listed = key;
            data = [...names].join(', ');
            writeCredit();
          }
          // After the loader has sent off what this pass asked for.
          window.setTimeout(sharpen);
          return tiles;
        };
        wake();
      },
      onTileLoad: (tile: Tile) => {
        if (tile.content?.cartographicOrigin) tile.content.cartographicOrigin.z += lift;
        drawn = true;
        window.clearTimeout(timer);
        // The loader only learns it has everything when it looks again, so look once tiles stop arriving.
        window.clearTimeout(settling);
        settling = window.setTimeout(wake, 200);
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
    if (visible) wake();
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

  /** Takes the ground height for an area and lets its tiles load. */
  function settle(here: Point, height: number): void {
    measuring = null;
    area = here;
    lift = -height;
    if (tileset) {
      tileset.options.loadTiles = shown;
      // A new area: rough first again.
      tileset.memoryAdjustedScreenSpaceError = FIRST_PASS;
    }
    if (drawn) state = 'ready';
    void draw(shown).catch(fail);
  }

  /** Finds the ground height if the view has moved to another area. */
  function measure(): void {
    const { lng, lat } = map.getCenter();
    const here = { lng, lat };
    if (measuring ? km(measuring, here) < AREA_KM : area && km(area, here) < AREA_KM) return;
    const known = KNOWN_GROUND.find(([x, y]) => km(here, { lng: x, lat: y }) < AREA_KM);
    if (known) {
      settle(here, known[2]);
      return;
    }
    measuring = here;
    state = 'loading';
    if (tileset) tileset.options.loadTiles = false;
    void draw(shown).catch(fail);
    groundHeight(TOKEN!, lng, lat, AbortSignal.timeout(LOAD_TIMEOUT_MS)).then(
      height => {
        if (measuring !== here) return; // the view has moved on
        settle(here, height);
        changed();
      },
      error => {
        if (measuring === here) fail(error);
      },
    );
  }

  // Fetched ahead of the first switch-on. This is only code and open connections: no tiles are
  // asked for, so nothing counts against the ion allowance.
  if (TOKEN)
    map.once('idle', () => {
      preconnect();
      void import('@deck.gl/geo-layers').catch(() => {});
      void import('@deck.gl/maplibre').catch(() => {});
    });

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
      preconnect();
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
      // Fetched while ion answers, not after. A failure shows up again in draw().
      void import('@deck.gl/geo-layers').catch(() => {});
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
