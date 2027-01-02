// Madrid's traffic on the map: moving dots on its streets, coloured by the city's counters, with a
// tag on the worst jams. The roads are OpenStreetMap's (OpenFreeMap tiles); tunnels are left out,
// so that no dot runs under the buildings. The Spain panel switches it (src/spain.ts).
//
// Drawn with deck.gl. On the flat map the dots sit under the 3D buildings, which hide them; on the
// photorealistic tiles they are draped onto the ground, so that roofs and walls hide them there too.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { cityBeneath, photoOnScreen } from '../city-3d-google';
import { constrained } from '../device';
import { make, setDeckLayers } from '../deck-overlay';
import { isRoadKind, place, plan, withoutRepeats, type Car, type Jam, type LngLat, type Reading, type Road } from './sim';

const ID = 'madrid-traffic';
const ROADS = 'madrid-traffic-roads';
/** Streets are drawn in the tiles, and dots told apart, from here. */
const MIN_ZOOM = 13;
const REFRESH_MS = 5 * 60_000;
const FRAME_MS = 33;

export const inMadrid = (lng: number, lat: number): boolean => lng > -3.89 && lng < -3.52 && lat > 40.31 && lat < 40.57;

export function madridTraffic(map: MapLibreMap, changed: () => void) {
  let on = true;
  let spain = false;
  let readings: Reading[] = [];
  let at = 0;
  let asked = 0;
  let failed = false;
  let cars: Car[] = [];
  let jams: Jam[] = [];
  let position = new Float64Array(0);
  let colour = new Uint8Array(0);
  /** What the cars were planned for; planned again when the view leaves it. */
  let planned: { lng: number; lat: number; zoom: number } | null = null;
  let stale = true;
  let builtAt = 0;
  let frame = 0;
  let drawnAt = 0;
  let drawing = false;
  let summary = '';
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  /** Laying moving dots on the photorealistic tiles is too much for a phone or tablet. */
  const tooHeavy = () => photoOnScreen() && constrained();

  const active = () => {
    const { lng, lat } = map.getCenter();
    return on && spain && !tooHeavy() && map.getZoom() >= MIN_ZOOM && inMadrid(lng, lat);
  };

  function say(): void {
    const text = !on
      ? 'Hidden from map'
      : tooHeavy()
        ? 'Off over photorealistic tiles on this device'
        : !active()
        ? 'Zoom in to the streets of Madrid'
        : !at
          ? failed ? 'Readings unavailable · plain white dots' : 'Loading readings…'
          : `${readings.length.toLocaleString('en-US')} counters · ${new Date(at).toISOString().slice(11, 16)} UTC`;
    if (text === summary) return;
    summary = text;
    changed();
  }

  async function load(): Promise<void> {
    if (Date.now() - asked < REFRESH_MS) return;
    asked = Date.now();
    try {
      const res = await fetch(`/api/${ID}`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      const answer = (await res.json()) as { at: number; items: Reading[] };
      readings = answer.items;
      at = answer.at;
      failed = false;
    } catch (e) {
      console.warn('[madrid-traffic]', e);
      failed = true;
      asked = Date.now() - REFRESH_MS + 60_000;
    }
    stale = true;
    planned = null;
  }

  function ensureRoads(): void {
    // An invisible layer, so the map loads the street lines the dots run on.
    if (!map.getSource(ROADS)) map.addSource(ROADS, { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '&copy; OpenStreetMap contributors, OpenFreeMap · Traffic: Ayuntamiento de Madrid' });
    if (!map.getLayer(ROADS)) map.addLayer({ id: ROADS, type: 'line', source: ROADS, 'source-layer': 'transportation', minzoom: MIN_ZOOM, paint: { 'line-opacity': 0 } });
  }

  function readRoads(): void {
    const { lng, lat } = map.getCenter();
    const zoom = map.getZoom();
    const span = (360 / 2 ** zoom) * (map.getContainer().clientWidth / 512);
    const moved = !planned || Math.abs(zoom - planned.zoom) > 0.6 || Math.abs(lng - planned.lng) > span * 0.25 || Math.abs(lat - planned.lat) > span * 0.2;
    if ((!moved && !stale) || Date.now() - builtAt < 1500) return;
    const roads: Road[] = [];
    for (const f of map.querySourceFeatures(ROADS, { sourceLayer: 'transportation' })) {
      const kind = String(f.properties.class);
      if (!isRoadKind(kind) || f.properties.brunnel === 'tunnel') continue;
      const oneway = Number(f.properties.oneway) === 1 ? 1 : Number(f.properties.oneway) === -1 ? -1 : 0;
      const g = f.geometry;
      const lines = (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) as LngLat[][];
      for (const line of lines) roads.push({ line, kind, oneway });
    }
    builtAt = Date.now();
    if (!roads.length) return;
    // The tiles reach well past the screen: spend the dots on what is near the view.
    const reach = span * 1.2;
    const near = roads.filter(r => r.line.some(p => Math.abs(p[0] - lng) < reach && Math.abs(p[1] - lat) < reach));
    // Roughly how high the camera stands, in metres: closer means denser.
    const height = ((156543 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom) * map.getContainer().clientHeight * 1.5;
    const spacing = height < 1000 ? 30 : height < 3000 ? 80 : height < 5000 ? 150 : 250;
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    ({ cars, jams } = plan(withoutRepeats(near), readings, spacing, small ? 1200 : 3500));
    position = new Float64Array(cars.length * 2);
    colour = new Uint8Array(cars.length * 4);
    planned = { lng, lat, zoom };
    stale = false;
  }

  async function draw(): Promise<void> {
    const seconds = still.matches ? 0 : (Date.now() % 86_400_000) / 1000;
    cars.forEach((car, i) => place(car, seconds, position, colour, i));
    const photo = photoOnScreen();
    const [{ ScatterplotLayer, TextLayer }, { _TerrainExtension }] = await Promise.all([import('@deck.gl/layers'), import('@deck.gl/extensions')]);
    if (!active()) return;
    // Under the buildings on the flat map; with the city's tiles, so they share its ground.
    const beforeId = photo ? cityBeneath(map) : map.getLayer('city-3d-walls') ? 'city-3d-walls' : map.getStyle().layers.find(l => l.type === 'symbol')?.id;
    const flat = { depthCompare: 'always', depthWriteEnabled: false };
    const dots = make(ScatterplotLayer as never, {
      id: `${ID}-dots-${photo ? 'photo' : 'map'}`,
      // A new object each frame, which is what tells deck.gl the dots have moved.
      data: { length: cars.length, attributes: { getPosition: { value: position.slice(), size: 2 }, getFillColor: { value: colour.slice(), size: 4 } } },
      beforeId,
      radiusUnits: 'meters',
      getRadius: 2.4,
      radiusMinPixels: 2,
      radiusMaxPixels: 5,
      ...(photo ? { extensions: [new _TerrainExtension()], terrainDrawMode: 'drape' } : { parameters: flat }),
    });
    const tags = make(TextLayer as never, {
      id: `${ID}-tags-${photo ? 'photo' : 'map'}`,
      data: jams,
      beforeId,
      getPosition: (jam: Jam) => jam.at,
      getText: (jam: Jam) => `JAM | LOAD ${jam.load}%`,
      getSize: 11,
      fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
      fontWeight: 600,
      getColor: [255, 255, 255, 255],
      getPixelOffset: [0, -16],
      background: true,
      getBackgroundColor: [20, 8, 8, 215],
      getBorderColor: [224, 82, 82, 255],
      getBorderWidth: 1,
      backgroundPadding: [6, 3],
      parameters: flat,
      ...(photo ? { extensions: [new _TerrainExtension()], terrainDrawMode: 'offset' } : {}),
    });
    await setDeckLayers(map, ID, [dots, tags], active);
  }

  function clear(): void {
    window.cancelAnimationFrame(frame);
    frame = 0;
    cars = [];
    jams = [];
    planned = null;
    stale = true;
    void setDeckLayers(map, ID, []);
    try {
      if (map.getLayer(ROADS)) map.removeLayer(ROADS);
      if (map.getSource(ROADS)) map.removeSource(ROADS);
    } catch {
      /* the style is being replaced */
    }
  }

  function tick(now: number): void {
    if (!active()) {
      clear();
      say();
      return;
    }
    frame = window.requestAnimationFrame(tick);
    if (now - drawnAt < FRAME_MS || drawing || document.hidden) return;
    drawnAt = now;
    try {
      void load();
      ensureRoads();
      readRoads();
    } catch (e) {
      // Usually the style is between looks: the next frame tries again.
      console.warn('[madrid-traffic]', e);
      return;
    }
    say();
    drawing = true;
    void draw()
      .catch(e => console.warn('[madrid-traffic]', e))
      .finally(() => (drawing = false));
  }

  /** Starts or stops to match the view and the switch. */
  function sync(): void {
    if (active()) {
      if (!frame) frame = window.requestAnimationFrame(tick);
    } else if (frame) clear();
    say();
  }

  map.on('sourcedata', e => {
    if (e.sourceId === ROADS && e.tile) stale = true;
  });
  map.on('moveend', sync);
  // The photorealistic tiles can come or go without the map moving.
  map.on('idle', sync);

  return {
    get on() {
      return on;
    },
    summary: () => summary,
    toggle(): void {
      on = !on;
      sync();
      changed();
    },
    /** Whether the Spain panel is up. */
    setSpain(next: boolean): void {
      spain = next;
      sync();
    },
  };
}
