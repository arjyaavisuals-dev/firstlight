// Keeps Muni vehicles on the map's streets: a graph of the road lines in the loaded tiles,
// the nearest point on it, and the way along it from one position to the next.

export type LngLat = [number, number];
export type Spot = { at: LngLat; a: string; b: string };

const RAD = Math.PI / 180;
// Metres east and north per degree around San Francisco.
const KX = 111_320 * Math.cos(37.76 * RAD), KY = 111_320;
const CELL = 0.002;

export const metres = (p: LngLat, q: LngLat) => Math.hypot((q[0] - p[0]) * KX, (q[1] - p[1]) * KY);
export const direction = (p: LngLat, q: LngLat) => Math.atan2((q[0] - p[0]) * KX, (q[1] - p[1]) * KY) / RAD;
// How far apart two headings are, 0 to 180.
const turn = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

export function roadGraph(lines: LngLat[][]) {
  const nodes = new Map<string, LngLat>();
  const links = new Map<string, Set<string>>();
  const cells = new Map<string, [string, string][]>();
  const key = (p: LngLat) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
  const cell = (x: number, y: number) => `${x},${y}`;

  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const a = key(line[i - 1]), b = key(line[i]);
      // Neighbouring tiles repeat the segments on their edge.
      if (a === b || links.get(a)?.has(b)) continue;
      nodes.set(a, line[i - 1]);
      nodes.set(b, line[i]);
      (links.get(a) ?? links.set(a, new Set()).get(a)!).add(b);
      (links.get(b) ?? links.set(b, new Set()).get(b)!).add(a);
      const [p, q] = [line[i - 1], line[i]];
      for (let x = Math.floor(Math.min(p[0], q[0]) / CELL); x <= Math.floor(Math.max(p[0], q[0]) / CELL); x++)
        for (let y = Math.floor(Math.min(p[1], q[1]) / CELL); y <= Math.floor(Math.max(p[1], q[1]) / CELL); y++)
          (cells.get(cell(x, y)) ?? cells.set(cell(x, y), []).get(cell(x, y))!).push([a, b]);
    }

  // The closest point on a street within `reach` metres. With a heading, a street running
  // that way (either direction) wins over a slightly nearer one crossing it.
  function snap(p: LngLat, bearing?: number, reach = 35): Spot | null {
    let best: Spot | null = null;
    let score = Infinity;
    const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let y = cy - 1; y <= cy + 1; y++)
        for (const [a, b] of cells.get(cell(x, y)) ?? []) {
          const q = nodes.get(a)!, r = nodes.get(b)!;
          const dx = (r[0] - q[0]) * KX, dy = (r[1] - q[1]) * KY;
          const t = Math.min(Math.max(((p[0] - q[0]) * KX * dx + (p[1] - q[1]) * KY * dy) / (dx * dx + dy * dy), 0), 1);
          const at: LngLat = [q[0] + (r[0] - q[0]) * t, q[1] + (r[1] - q[1]) * t];
          const away = metres(p, at);
          if (away > reach) continue;
          const off = bearing === undefined ? 0 : Math.min(turn(direction(q, r), bearing), turn(direction(r, q), bearing));
          if (away + off / 3 < score) {
            score = away + off / 3;
            best = { at, a, b };
          }
        }
    return best;
  }

  // The shortest way along the streets, or null if there is none shorter than `limit` metres.
  function path(from: Spot, to: Spot, limit: number): LngLat[] | null {
    if ((from.a === to.a && from.b === to.b) || (from.a === to.b && from.b === to.a)) return [from.at, to.at];
    const dist = new Map<string, number>();
    const came = new Map<string, string>();
    const open = new Set<string>();
    const reach = (n: string, d: number, via?: string) => {
      if (d > limit || d >= (dist.get(n) ?? Infinity)) return;
      dist.set(n, d);
      if (via) came.set(n, via);
      open.add(n);
    };
    for (const n of [from.a, from.b]) reach(n, metres(from.at, nodes.get(n)!));
    let end = '', total = limit;
    while (open.size) {
      let n = '';
      for (const m of open) if (!n || dist.get(m)! < dist.get(n)!) n = m;
      open.delete(n);
      const d = dist.get(n)!;
      if (d >= total) break;
      if ((n === to.a || n === to.b) && d + metres(nodes.get(n)!, to.at) < total) {
        total = d + metres(nodes.get(n)!, to.at);
        end = n;
      }
      for (const m of links.get(n)!) reach(m, d + metres(nodes.get(n)!, nodes.get(m)!), n);
    }
    if (!end) return null;
    const way: LngLat[] = [to.at];
    for (let n: string | undefined = end; n; n = came.get(n)) way.unshift(nodes.get(n)!);
    way.unshift(from.at);
    return way;
  }

  // Which way a vehicle standing at `spot` faces: along the street, on the side nearer `bearing`.
  function facing(spot: Spot, bearing: number): number {
    const along = direction(nodes.get(spot.a)!, nodes.get(spot.b)!);
    return turn(along, bearing) <= 90 ? along : along + 180;
  }

  return { snap, path, facing };
}

// The point `t` (0 to 1) of the way along a path, and the heading there.
export function along(way: LngLat[], t: number): { at: LngLat; bearing?: number } {
  const lengths = way.slice(1).map((p, i) => metres(way[i], p));
  let left = Math.min(Math.max(t, 0), 1) * lengths.reduce((a, b) => a + b, 0);
  let bearing: number | undefined;
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] < 0.5) continue;
    const [p, q] = [way[i], way[i + 1]];
    bearing = direction(p, q);
    if (left <= lengths[i]) {
      const f = left / lengths[i];
      return { at: [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f], bearing };
    }
    left -= lengths[i];
  }
  return { at: way[way.length - 1], bearing };
}
