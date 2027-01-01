// How Spain's trains move: along the railway lines in the loaded map tiles, at a capped speed.
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Train } from '../api/_spain-live';
import { along, metres, roadGraph, type LngLat } from './muni-roads';

const RAILS = 'spain-rails';
/** Tracks are loaded, and trains kept to them, from this zoom. */
const RAIL_ZOOM = 11;
/** Top speed on screen, metres a second: about 60 and 120 km/h. */
const SPEED = { commuter: 17, long: 33 };
const REPORT_MS = 30_000;
/** Further than this is not animated: the train is simply put there. */
const JUMP_M = 3000;

type Run = { train: Train; way: LngLat[]; start: number; ms: number; bearing: number };
export type Placed = { train: Train; at: LngLat; bearing: number };

export function trainMotion(map: MapLibreMap) {
  const runs = new Map<string, Run>();
  let tracks: ReturnType<typeof roadGraph> | null = null;
  let stale = true;
  let builtAt = 0;

  function place(run: Run, now: number): Placed {
    const t = run.ms ? Math.min(1, (now - run.start) / run.ms) : 1;
    const here = run.way.length > 1 ? along(run.way, t) : { at: run.way[0], bearing: undefined };
    run.bearing = here.bearing ?? run.bearing;
    return { train: run.train, at: here.at, bearing: run.bearing };
  }

  /** Sends a train from where it is drawn (`from`) to where it was reported. */
  function route(train: Train, from: LngLat | null, bearing: number): Run {
    const reported: LngLat = [train.lng, train.lat];
    const graph = map.getZoom() >= RAIL_ZOOM ? tracks : null;
    const end = graph?.snap(reported, undefined, 150);
    const to = end?.at ?? reported;
    let way: LngLat[] = [to];
    if (from && metres(from, to) > 5 && metres(from, to) < JUMP_M) {
      const start = graph?.snap(from, undefined, 150);
      if (graph && start && end) way = graph.path(start, end, metres(start.at, end.at) * 1.6 + 200) ?? way;
      // Too far out to tell a straight line from the track.
      else if (!graph) way = [from, to];
    }
    const length = way.slice(1).reduce((sum, p, i) => sum + metres(way[i], p), 0);
    if (way.length === 1 && graph && end) bearing = graph.facing(end, bearing);
    const ms = length ? Math.max(REPORT_MS, (length / SPEED[train.kind]) * 1000) : 0;
    return { train, way, start: Date.now(), ms, bearing };
  }

  /** Reads the tracks in view, then moves every train on to them. */
  function read(): void {
    if (!stale || map.getZoom() < RAIL_ZOOM || Date.now() - builtAt < 2000 || !map.getSource(RAILS)) return;
    const lines: LngLat[][] = [];
    for (const f of map.querySourceFeatures(RAILS, { sourceLayer: 'transportation' })) {
      if (f.properties.class !== 'rail' && f.properties.class !== 'transit') continue;
      const g = f.geometry;
      if (g.type === 'LineString') lines.push(g.coordinates as LngLat[]);
      else if (g.type === 'MultiLineString') lines.push(...(g.coordinates as LngLat[][]));
    }
    if (!lines.length) return;
    tracks = roadGraph(lines);
    stale = false;
    builtAt = Date.now();
    for (const [id, run] of runs) {
      const now = place(run, builtAt);
      runs.set(id, route(run.train, now.at, now.bearing));
    }
  }

  map.on('moveend', () => (stale = true));
  map.on('sourcedata', e => {
    if (e.sourceId === RAILS && e.tile) stale = true;
  });

  return {
    /** An invisible layer, so the map loads the railway lines. */
    sync(on: boolean): void {
      if (!on) {
        if (map.getLayer(RAILS)) map.removeLayer(RAILS);
        if (map.getSource(RAILS)) map.removeSource(RAILS);
        tracks = null;
        stale = true;
        return;
      }
      if (!map.getSource(RAILS)) map.addSource(RAILS, { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '&copy; OpenStreetMap contributors, OpenFreeMap' });
      if (!map.getLayer(RAILS)) map.addLayer({ id: RAILS, type: 'line', source: RAILS, 'source-layer': 'transportation', minzoom: RAIL_ZOOM, paint: { 'line-opacity': 0 } });
    },
    update(trains: Train[]): void {
      const now = Date.now();
      const seen = new Set<string>();
      for (const train of trains) {
        seen.add(train.id);
        const old = runs.get(train.id);
        const here = old ? place(old, now) : null;
        runs.set(train.id, route(train, here?.at ?? null, here?.bearing ?? 0));
      }
      for (const id of runs.keys()) if (!seen.has(id)) runs.delete(id);
    },
    all(): Placed[] {
      read();
      const now = Date.now();
      return [...runs.values()].map(run => place(run, now));
    },
    get(id: string): Placed | null {
      const run = runs.get(id);
      return run ? place(run, Date.now()) : null;
    },
    clear: () => runs.clear(),
  };
}

/** A train car seen from above, nose up, so the map can turn it along the track. */
export function trainCar(colour: string): ImageData {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.canvas.width = 14 * 3;
  ctx.canvas.height = 46 * 3;
  ctx.scale(3, 3);
  const box = (fill: string, x: number, y: number, w: number, h: number, r: number | number[]) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  box('rgba(0, 0, 0, 0.3)', 3, 3, 10, 43, 4); // shadow
  box('#39434d', 1, 0, 11, 44, [5.5, 5.5, 3, 3]); // outline
  box('#eef1f4', 2, 1, 9, 42, [4.5, 4.5, 2, 2]); // body
  box(colour, 2, 8, 1.5, 33, 0);
  box(colour, 9.5, 8, 1.5, 33, 0);
  box('#1d2a36', 3.5, 3, 6, 3.5, [3, 3, 1, 1]); // windscreen
  box('#b9c2cb', 4.5, 10, 4, 12, 1); // roof units
  box('#b9c2cb', 4.5, 27, 4, 12, 1);
  box('#39434d', 2, 24, 9, 1.2, 0); // joint between cars
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}
