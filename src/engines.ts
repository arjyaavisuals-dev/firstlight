// Where a plane's engines are, for its contrails and its exhaust glow. Positions are in metres from
// the middle of the model, `x` forward (the nose is +x), `y` up, `z` to the side; `r` is the nozzle's
// radius. Pure, so it can be tested. A manifest entry lists them as "engines" (see the README).

export type Engine = { x: number; y: number; z: number; r: number };
export type Vec3 = readonly [number, number, number];

const MAX_ENGINES = 8;
const MAX_OFFSET_M = 200;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The engines a manifest lists, or undefined when it lists none that are usable. An engine with
 * `"mirror": true` and a side offset stands for the pair, one on each side.
 */
export function parseEngines(raw: unknown): Engine[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Engine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const x = num(r.x);
    const z = num(r.z) ?? 0;
    if (x === null) continue;
    const y = num(r.y) ?? 0;
    const radius = clamp(num(r.r) ?? 0.5, 0.05, 5);
    const engine = { x: clamp(x, -MAX_OFFSET_M, MAX_OFFSET_M), y: clamp(y, -MAX_OFFSET_M, MAX_OFFSET_M), z: clamp(z, -MAX_OFFSET_M, MAX_OFFSET_M), r: radius };
    out.push(engine);
    if (r.mirror === true && engine.z !== 0) out.push({ ...engine, z: -engine.z });
  }
  return out.length ? out.slice(0, MAX_ENGINES) : undefined;
}

/** The engines to use for a model: its own, or one nozzle at the tail when it lists none. */
export function enginesFor(entry: { lengthM: number; engines?: Engine[] } | null, lengthM: number): Engine[] {
  if (entry?.engines?.length) return entry.engines;
  return [{ x: -0.46 * lengthM, y: 0, z: 0, r: Math.max(0.2, 0.03 * lengthM) }];
}

/**
 * Where the contrails start. The trails of engines on one side join within moments, so each side
 * has one, from the middle of its engines; a single engine or a row down the middle has its own.
 */
export function emitterPoints(engines: readonly Engine[]): Vec3[] {
  const groups: Engine[][] = [[], [], []];
  for (const e of engines) groups[e.z < -0.05 ? 0 : e.z > 0.05 ? 1 : 2].push(e);
  return groups
    .filter(g => g.length > 0)
    .map(g => {
      const n = g.length;
      // A little aft of the nozzle, where the exhaust leaves the plane.
      return [g.reduce((a, e) => a + e.x - 0.5 * e.r, 0) / n, g.reduce((a, e) => a + e.y, 0) / n, g.reduce((a, e) => a + e.z, 0) / n] as const;
    });
}
