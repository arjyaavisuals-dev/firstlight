// Contour lines of the aurora grid (360 x 181, one degree, starting at 180° W, 90° S), by
// marching squares.

const W = 360;
const H = 181;
/** Probabilities (%) that get a dashed line. */
export const LEVELS = [10, 30, 60];
/** The equatorward edge is not looked for closer to the equator than this. */
const MIN_EDGE_LAT = 25;
/** A bigger step in latitude between neighbouring longitudes is two separate edges. */
const MAX_EDGE_STEP = 6;

type Point = [number, number];
type Segment = { ends: [number, number]; points: [Point, Point] };
export type ContourFeature = {
  type: 'Feature';
  properties: { level: number; kind: 'level' | 'edge' };
  geometry: { type: 'LineString'; coordinates: Point[] };
};

export function decodeGrid(base64: string): Uint8Array {
  const text = atob(base64);
  const grid = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) grid[i] = text.charCodeAt(i);
  if (grid.length !== W * H) throw new Error(`aurora grid of ${grid.length} cells`);
  return grid;
}

// A cell's edges: 0 bottom, 1 right, 2 top, 3 left. Which pairs the line joins, by the corners
// inside it (1 bottom left, 2 bottom right, 4 top right, 8 top left). 5 and 10 are saddles.
const CASES: Record<number, [number, number][]> = {
  1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]], 6: [[0, 2]], 7: [[3, 2]],
  8: [[2, 3]], 9: [[0, 2]], 11: [[1, 2]], 12: [[3, 1]], 13: [[0, 1]], 14: [[3, 0]],
};

/** The lines where the grid crosses `level`, cut where they reach the dateline. */
export function contourLines(grid: Uint8Array, level: number): Point[][] {
  // Half a step under the level, so no line runs exactly through a grid point.
  const iso = level - 0.5;
  const segments: Segment[] = [];
  const at = new Map<number, number[]>();
  const cross = (a: number, b: number) => (iso - a) / (b - a);

  for (let j = 0; j < H - 1; j++) {
    for (let i = 0; i < W; i++) {
      const next = (i + 1) % W;
      const bl = grid[j * W + i]!;
      const br = grid[j * W + next]!;
      const tr = grid[(j + 1) * W + next]!;
      const tl = grid[(j + 1) * W + i]!;
      const mask = (bl > iso ? 1 : 0) | (br > iso ? 2 : 0) | (tr > iso ? 4 : 0) | (tl > iso ? 8 : 0);
      if (mask === 0 || mask === 15) continue;
      let pairs = CASES[mask];
      if (!pairs) {
        const joined = (bl + br + tr + tl) / 4 > iso;
        pairs = (mask === 5) === joined ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
      }
      const x = i - 180;
      const y = j - 90;
      const edge = (e: number): [number, Point] => {
        if (e === 0) return [j * W + i, [x + cross(bl, br), y]];
        if (e === 2) return [(j + 1) * W + i, [x + cross(tl, tr), y + 1]];
        // Upright edges are numbered after all the level ones.
        if (e === 3) return [(H + j) * W + i, [x, y + cross(bl, tl)]];
        return [(H + j) * W + next, [x + 1, y + cross(br, tr)]];
      };
      for (const [a, b] of pairs) {
        const [ka, pa] = edge(a);
        const [kb, pb] = edge(b);
        for (const key of [ka, kb]) {
          const list = at.get(key);
          if (list) list.push(segments.length);
          else at.set(key, [segments.length]);
        }
        segments.push({ ends: [ka, kb], points: [pa, pb] });
      }
    }
  }

  // Join the pieces into long lines: dashes restart on every piece otherwise.
  const used = new Uint8Array(segments.length);
  const lines: Point[][] = [];
  function walk(start: number, from: number): void {
    let line: Point[] = [];
    let s: number | undefined = start;
    let key = from;
    while (s !== undefined) {
      used[s] = 1;
      const { ends, points }: Segment = segments[s]!;
      const first = ends[0] === key ? 0 : 1;
      const a = points[first]!;
      const b = points[1 - first]!;
      const last = line[line.length - 1];
      if (!last) line.push(a);
      else if (Math.abs(last[0] - a[0]) > 180) {
        lines.push(line);
        line = [a];
      }
      line.push(b);
      key = ends[1 - first]!;
      s = at.get(key)!.find(n => !used[n]);
    }
    lines.push(line);
  }
  // Open lines from their ends first, then the rings.
  for (const [key, list] of at) if (list.length === 1 && !used[list[0]!]) walk(list[0]!, key);
  segments.forEach((segment, s) => {
    if (!used[s]) walk(s, segment.ends[0]);
  });
  return lines;
}

/** For each longitude, the latitude where `level` is first reached coming from the equator. */
export function equatorwardEdge(grid: Uint8Array, level: number): Point[][] {
  const iso = level - 0.5;
  const lines: Point[][] = [];
  for (const side of [1, -1]) {
    let line: Point[] = [];
    const cut = () => {
      if (line.length > 1) lines.push(line);
      line = [];
    };
    for (let i = 0; i <= W; i++) {
      const value = (lat: number) => grid[(lat + 90) * W + (i % W)]!;
      let found: number | null = null;
      for (let d = MIN_EDGE_LAT; d < 90; d++) {
        const inner = value(side * (d - 1));
        const here = value(side * d);
        // Two cells in a row, so a lone speck is not taken for the oval.
        if (inner > iso || here <= iso || value(side * (d + 1)) <= iso) continue;
        found = side * (d - 1 + (iso - inner) / (here - inner));
        break;
      }
      const last = line[line.length - 1];
      if (found === null || (last && Math.abs(last[1] - found) > MAX_EDGE_STEP)) cut();
      if (found !== null) line.push([i - 180, found]);
    }
    cut();
  }
  return lines;
}

export function contourFeatures(grid: Uint8Array): { type: 'FeatureCollection'; features: ContourFeature[] } {
  const feature = (level: number, kind: 'level' | 'edge') => (coordinates: Point[]): ContourFeature => ({
    type: 'Feature',
    properties: { level, kind },
    geometry: { type: 'LineString', coordinates },
  });
  return {
    type: 'FeatureCollection',
    features: [
      ...LEVELS.flatMap(level => contourLines(grid, level).map(feature(level, 'level'))),
      ...equatorwardEdge(grid, LEVELS[0]!).map(feature(LEVELS[0]!, 'edge')),
    ],
  };
}
