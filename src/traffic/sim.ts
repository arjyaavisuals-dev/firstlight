// The moving dots: how vehicles are placed on road lines and where each is at a given moment.
// After the Street Traffic layer of God's Eye View (MIT License, Copyright (c) 2026 Bilawal Sidhu,
// https://github.com/bilawalsidhu/gods-eye-view): its speeds, densities, lanes, queues, stop-and-go
// jams and colours. Here a dot's place is worked out from the clock alone, so nothing has to be
// stored from one frame to the next.
//
// The dots are simulated. The city's counters set how thick and how fast the traffic is.

export type LngLat = [number, number];
export type Road = { line: LngLat[]; kind: string; oneway: -1 | 0 | 1 };
export type Reading = [number, number, number, number];
export type Bucket = 'free' | 'slow' | 'jam';

/** Metres a second, dots for each spacing, lanes and the widest offset from the centre line. */
const KINDS: Record<string, [number, number, number, number]> = {
  motorway: [25, 3, 3, 9],
  trunk: [20, 2.5, 2, 7.5],
  primary: [14, 2, 2, 7],
  secondary: [11, 1.5, 1, 4.5],
  tertiary: [8, 1, 1, 3.5],
  minor: [5, 0.5, 1, 2.6],
};
export const isRoadKind = (kind: string): boolean => kind in KINDS;

const LANE_M = 3.4;
const LANE_SPEEDS = [1.1, 1, 0.9];
const HEADWAY_M = { free: 34, sim: 34, slow: 22, jam: 13 };
const MOVE_S = 2.2, STOP_S = 3.4;
const ENDS_M = 6;
/** The city's four service levels, as current speed over free speed. */
const LEVELS = [0.92, 0.7, 0.45, 0.2];
/** A counter speaks for road within this many metres of it. */
const REACH_M = 30;

export const COLOURS: Record<Bucket | 'sim', [number, number, number, number]> = {
  free: [46, 204, 113, 230],
  slow: [240, 178, 62, 230],
  jam: [224, 82, 82, 230],
  sim: [255, 255, 255, 215],
};

const KY = 111_320;
const KX = KY * Math.cos((40.42 * Math.PI) / 180);
export const metres = (p: LngLat, q: LngLat): number => Math.hypot((q[0] - p[0]) * KX, (q[1] - p[1]) * KY);

export const bucketOf = (level: number): Bucket => (level >= 0.85 ? 'free' : level >= 0.55 ? 'slow' : 'jam');

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Tiles repeat the road on their edges: keeps each stretch between two points once. */
export function withoutRepeats(roads: Road[]): Road[] {
  const seen = new Set<string>();
  const key = (p: LngLat) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
  const out: Road[] = [];
  for (const road of roads) {
    let run: LngLat[] = [];
    const end = () => {
      if (run.length > 1) out.push({ ...road, line: run });
      run = [];
    };
    for (let i = 1; i < road.line.length; i++) {
      const a = road.line[i - 1]!, b = road.line[i]!;
      const [p, q] = [key(a), key(b)];
      const id = p < q ? `${p}|${q}` : `${q}|${p}`;
      if (p === q || seen.has(id)) {
        end();
        continue;
      }
      seen.add(id);
      if (!run.length) run.push(a);
      run.push(b);
    }
    end();
  }
  return out;
}

/** Counters in squares about 100 m across, to find those beside a road quickly. */
export function indexReadings(readings: Reading[]) {
  const cells = new Map<string, Reading[]>();
  const cell = (lng: number, lat: number) => [Math.floor(lng / 0.0012), Math.floor(lat / 0.0009)] as const;
  for (const r of readings) {
    const key = cell(r[0], r[1]).join();
    (cells.get(key) ?? cells.set(key, []).get(key)!).push(r);
  }
  /** The nearest counter to the segment a-b, within reach. */
  return (a: LngLat, b: LngLat): { reading: Reading; away: number } | null => {
    const [x0, y0] = cell(Math.min(a[0], b[0]), Math.min(a[1], b[1]));
    const [x1, y1] = cell(Math.max(a[0], b[0]), Math.max(a[1], b[1]));
    const dx = (b[0] - a[0]) * KX, dy = (b[1] - a[1]) * KY;
    let best: { reading: Reading; away: number } | null = null;
    for (let x = x0 - 1; x <= x1 + 1; x++)
      for (let y = y0 - 1; y <= y1 + 1; y++)
        for (const r of cells.get(`${x},${y}`) ?? []) {
          const px = (r[0] - a[0]) * KX, py = (r[1] - a[1]) * KY;
          const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
          const away = Math.hypot(px - t * dx, py - t * dy);
          if (away <= REACH_M && (!best || away < best.away)) best = { reading: r, away };
        }
    return best;
  };
}

type Path = { points: LngLat[]; at: number[]; /** Rightward unit vector at each point, metres. */ right: [number, number][]; length: number };

function pathOf(line: LngLat[]): Path {
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1]! + metres(line[i - 1]!, line[i]!));
  const normal = (i: number): [number, number] => {
    const a = line[i]!, b = line[i + 1]!;
    const dx = (b[0] - a[0]) * KX, dy = (b[1] - a[1]) * KY;
    const d = Math.hypot(dx, dy) || 1;
    return [dy / d, -dx / d];
  };
  const right = line.map((_, i): [number, number] => {
    const [a, b] = [normal(Math.max(0, i - 1)), normal(Math.min(line.length - 2, i))];
    const x = a[0] + b[0], y = a[1] + b[1];
    const d = Math.hypot(x, y) || 1;
    return [x / d, y / d];
  });
  return { points: line, at, right, length: at[at.length - 1]! };
}

export type Car = { path: Path; start: number; direction: 1 | -1; offset: number; speed: number; creep: number | null; colour: [number, number, number, number] };
export type Jam = { at: LngLat; load: number };

/**
 * The cars for these roads, no more than `cap`, and the jammed places to tag.
 * `spacing` is the metres of road for each car before road class and congestion thin or pack them.
 */
export function plan(roads: Road[], readings: Reading[], spacing: number, cap: number): { cars: Car[]; jams: Jam[] } {
  const near = indexReadings(readings);
  const planned = roads.map(road => {
    const path = pathOf(road.line);
    let found: { reading: Reading; away: number } | null = null;
    for (let i = 1; i < road.line.length; i++) {
      const hit = near(road.line[i - 1]!, road.line[i]!);
      if (hit && (!found || hit.away < found.away)) found = hit;
    }
    const reading = found?.reading;
    const level = reading ? LEVELS[reading[2]]! : undefined;
    const kind = KINDS[road.kind] ?? KINDS.minor!;
    const density = level === undefined ? 1 : Math.min(4, 1 / Math.max(level, 0.25));
    const first = road.line[0]!, last = road.line[road.line.length - 1]!;
    const seed = hash(`${first[0].toFixed(5)},${first[1].toFixed(5)},${last[0].toFixed(5)},${last[1].toFixed(5)}`);
    return { road, path, kind, level, load: reading?.[3] ?? 0, seed, ideal: (path.length / spacing) * kind[1] * density };
  });
  const share = Math.min(1, cap / (planned.reduce((sum, p) => sum + p.ideal, 0) || 1));

  const cars: Car[] = [];
  const jams: (Jam & { weight: number })[] = [];
  for (const { road, path, kind, level, load, seed, ideal } of planned) {
    if (path.length < 2 * ENDS_M) continue;
    const bucket = level === undefined ? null : bucketOf(level);
    if (bucket === 'jam' && path.length > 60) {
      const i = Math.floor(road.line.length / 2);
      const a = road.line[i - 1]!, b = road.line[i]!;
      jams.push({ at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], load, weight: path.length * (1 - level!) });
    }
    const next = random(seed);
    // A short stretch has a car some of the time, in proportion.
    const count = Math.floor(ideal * share + next());
    const [mps, , lanes, widest] = kind;
    const oneway = road.oneway;
    const room = Math.max(1, Math.min(lanes, Math.floor((oneway ? widest * 2 : widest) / LANE_M)));
    const headway = HEADWAY_M[bucket ?? 'sim'];
    // Jammed cars stand in queues of four to eight, a few metres apart.
    let queued = 0, anchor = 0, way: 1 | -1 = 1, lane = 0, behind = 0;
    for (let n = 0; n < count && cars.length < cap; n++) {
      let start: number;
      if (bucket === 'jam') {
        if (!queued) {
          queued = 4 + Math.floor(next() * 5);
          anchor = next() * path.length;
          way = oneway || (next() < 0.5 ? 1 : -1);
          lane = Math.floor(next() * room);
          behind = 0;
        } else behind += 6 + next() * 6;
        queued--;
        start = anchor - behind * way;
      } else {
        way = oneway || (n % 2 ? -1 : 1);
        const slot = Math.floor(oneway ? n : n / 2);
        lane = slot % room;
        const step = Math.max(headway, path.length / Math.ceil(count / (oneway ? 1 : 2) / room));
        start = (seed % 97) + Math.floor(slot / room) * step + lane * headway * 0.5;
      }
      const side = oneway ? (lane - (room - 1) / 2) * LANE_M : Math.min((lane + 0.5) * LANE_M, widest);
      const jitter = 0.9 + ((seed & 0xffff) / 0xffff) * 0.2;
      cars.push({
        path,
        start: ((start % path.length) + path.length) % path.length,
        direction: way,
        offset: side * way,
        speed: mps * jitter * LANE_SPEEDS[Math.min(lane, 2)]! * (level === undefined ? 1 : Math.max(0.15, level)),
        creep: bucket === 'jam' ? ((seed + (way > 0 ? 0 : 2800)) % 5600) / 1000 : null,
        colour: COLOURS[bucket ?? 'sim'],
      });
    }
  }

  // The worst jams, well apart from one another.
  const kept: Jam[] = [];
  for (const jam of jams.sort((a, b) => b.weight - a.weight)) {
    if (kept.length >= 6) break;
    if (kept.every(other => metres(other.at, jam.at) > spacing * 8)) kept.push({ at: jam.at, load: jam.load });
  }
  return { cars, jams: kept };
}

/** Where a car is `seconds` into the clock, and how solid: it fades at the ends of its stretch. */
export function place(car: Car, seconds: number, position: Float64Array, colour: Uint8Array, i: number): void {
  const { path } = car;
  let moving = seconds;
  if (car.creep !== null) {
    // Stop and go, together along a road and direction.
    const t = seconds + car.creep;
    moving = Math.floor(t / (MOVE_S + STOP_S)) * MOVE_S + Math.min(t % (MOVE_S + STOP_S), MOVE_S);
  }
  let s = (car.start + car.direction * car.speed * moving) % path.length;
  if (s < 0) s += path.length;
  let low = 0, high = path.at.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (path.at[mid]! <= s) low = mid;
    else high = mid;
  }
  const t = (s - path.at[low]!) / (path.at[high]! - path.at[low]! || 1);
  const a = path.points[low]!, b = path.points[high]!;
  const ra = path.right[low]!, rb = path.right[high]!;
  position[i * 2] = a[0] + (b[0] - a[0]) * t + ((ra[0] + (rb[0] - ra[0]) * t) * car.offset) / KX;
  position[i * 2 + 1] = a[1] + (b[1] - a[1]) * t + ((ra[1] + (rb[1] - ra[1]) * t) * car.offset) / KY;
  colour.set(car.colour, i * 4);
  colour[i * 4 + 3] = car.colour[3] * Math.min(1, s / ENDS_M, (path.length - s) / ENDS_M);
}
