// A contrail: the trail of ice that a plane in cold, thin air leaves behind it. It is kept as points
// fixed in the world, spaced along the path the engines flew, and drawn as three soft ribbons set
// round that path (so it shows from any side). It starts as a thin line a little behind the engine,
// widens as it ages, and fades with distance and with time. Pure maths, so it can be tested;
// plane-3d-effects.ts puts it on the screen.

export type V3 = { x: number; y: number; z: number };
/** A point of a trail, in map (Mercator) units, with when it was laid, ms. */
export type Pt = V3 & { t: number };
export type Trail = { pts: Pt[] };

/** How far behind the plane the trail reaches, metres of map. */
export const TRAIL_LEN_M = 14_000;
export const MAX_POINTS = 140;
export const SPACING_M = TRAIL_LEN_M / MAX_POINTS;
/** Most points laid in one frame: a fast clock may cover many kilometres between frames. */
const MAX_SPAWN = 60;
/** A jump this long is not flying (a restart): the trail is dropped. */
const RESET_M = 80_000;
/** The trail takes this long after the engine to become visible: ice needs a moment to form. */
export const FORM_M = 600;
/** Ice at these ages (real time, ms) begins to thin and is gone. */
const FADE_FROM_MS = 45_000;
const FADE_TO_MS = 110_000;

export const RIBBONS = 3;
/** The ribbons' points: the engine itself and the trail's. */
export const RIBBON_CAP = MAX_POINTS + 1;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const dist3 = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export const newTrail = (): Trail => ({ pts: [] });

/**
 * Lay points along the trail from its newest to `p` (the engine now), one every SPACING_M, where
 * `mPerUnit` is metres to a map unit. A trail that has no points yet, or that the engine has left
 * far behind, starts again.
 */
export function emit(trail: Trail, p: V3, nowMs: number, mPerUnit: number): void {
  if (!Number.isFinite(p.x + p.y + p.z)) return;
  const head = trail.pts[0];
  if (!head) {
    trail.pts.unshift({ x: p.x, y: p.y, z: p.z, t: nowMs });
    return;
  }
  const d = dist3(head, p) * mPerUnit;
  if (!(d < RESET_M)) {
    trail.pts.length = 0;
    trail.pts.unshift({ x: p.x, y: p.y, z: p.z, t: nowMs });
    return;
  }
  if (d < SPACING_M) return;
  const whole = Math.floor(d / SPACING_M);
  const n = Math.min(MAX_SPAWN, whole);
  // Normally one point every SPACING_M; if there are too many to lay, spread those that are over the whole way.
  const step = n < whole ? d / n : SPACING_M;
  const from = { x: head.x, y: head.y, z: head.z };
  for (let k = 1; k <= n; k++) {
    const f = (k * step) / d;
    trail.pts.unshift({ x: from.x + (p.x - from.x) * f, y: from.y + (p.y - from.y) * f, z: from.z + (p.z - from.z) * f, t: nowMs });
  }
  if (trail.pts.length > MAX_POINTS) trail.pts.length = MAX_POINTS;
}

/** How visible the trail is, 0..1, at `cumM` metres behind the engine and `ageMs` after it was laid. */
export function alphaAt(cumM: number, ageMs: number): number {
  const forming = smoothstep(0, FORM_M, cumM);
  const reach = 1 - smoothstep(0.5 * TRAIL_LEN_M, TRAIL_LEN_M, cumM);
  const aging = 1 - smoothstep(FADE_FROM_MS, FADE_TO_MS, ageMs);
  return forming * reach * aging;
}

/** Half the trail's width, metres, `cumM` behind the engine: it spreads fast at first and then slowly. */
export function halfWidthM(cumM: number, startM: number, endM: number): number {
  return startM + (endM - startM) * Math.sqrt(clamp01(cumM / TRAIL_LEN_M));
}

/** Contrails form only in air cold enough, from about 8 km up: 0 below 7.5 km, 1 above 9.5 km. */
export const altitudeFactor = (altM: number): number => smoothstep(7500, 9500, altM);

/** How bright the trail is lit, 0.12..1, from the sun's own ambient and power (see sun.ts). */
export const litBy = (ambient: number, sunPower: number): number => Math.min(1, Math.max(0.12, (ambient * 0.5 + sunPower * 0.2) / 1.1));

/** The ribbons' buffers: for each of RIBBONS ribbons, two vertices (one each side) for each of `RIBBON_CAP` points. */
export type RibbonBuffers = { position: Float32Array; u: Float32Array; v: Float32Array; alpha: Float32Array; shade: Float32Array };

export function newRibbonBuffers(): RibbonBuffers {
  const verts = RIBBONS * RIBBON_CAP * 2;
  return { position: new Float32Array(verts * 3), u: new Float32Array(verts), v: new Float32Array(verts), alpha: new Float32Array(verts), shade: new Float32Array(verts) };
}

/**
 * The triangles, laid out by segment (each segment's triangles for every ribbon together) so that
 * drawing the first (points − 1) × RIBBONS × 6 indices draws exactly the segments in use.
 */
export function ribbonIndices(): Uint16Array {
  const out = new Uint16Array((RIBBON_CAP - 1) * RIBBONS * 6);
  let o = 0;
  for (let i = 0; i < RIBBON_CAP - 1; i++) {
    for (let k = 0; k < RIBBONS; k++) {
      const a = (k * RIBBON_CAP + i) * 2;
      const b = (k * RIBBON_CAP + i + 1) * 2;
      out[o++] = a;
      out[o++] = a + 1;
      out[o++] = b;
      out[o++] = a + 1;
      out[o++] = b + 1;
      out[o++] = b;
    }
  }
  return out;
}

/** Indices to draw for a trail of `points` points. */
export const indexCount = (points: number): number => Math.max(0, Math.min(points, RIBBON_CAP) - 1) * RIBBONS * 6;

/**
 * Fill the ribbons for `n` points of the trail, newest (the engine) first, in scene units; `cumM` is
 * each point's distance behind the engine and `ageMs` its age. `metresPerScene` converts scene units
 * to metres of map, `altFactor` is altitudeFactor() of the plane's height.
 */
export function fillRibbons(
  b: RibbonBuffers,
  pts: readonly V3[],
  n: number,
  cumM: ArrayLike<number>,
  ageMs: ArrayLike<number>,
  o: { startM: number; endM: number; metresPerScene: number; altFactor: number },
): void {
  const count = Math.min(n, RIBBON_CAP, pts.length);
  for (let i = 0; i < count; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(count - 1, i + 1)];
    // The way the trail runs here, toward the engine.
    let dx = prev.x - next.x;
    let dy = prev.y - next.y;
    let dz = prev.z - next.z;
    const dl = Math.hypot(dx, dy, dz);
    if (dl > 1e-9) {
      dx /= dl;
      dy /= dl;
      dz /= dl;
    } else {
      dx = 1;
      dy = 0;
      dz = 0;
    }
    // The level direction across it (the trail crossed with "up"), and the one at right angles to both.
    let sx = -dz;
    let sz = dx;
    const sl = Math.hypot(sx, sz);
    if (sl > 1e-4) {
      sx /= sl;
      sz /= sl;
    } else {
      sx = 1;
      sz = 0;
    }
    const px = dy * sz;
    const py = dz * sx - dx * sz;
    const pz = -dy * sx;
    const half = halfWidthM(cumM[i], o.startM, o.endM) / o.metresPerScene;
    const a = alphaAt(cumM[i], ageMs[i]) * o.altFactor;
    for (let k = 0; k < RIBBONS; k++) {
      const ang = (k * Math.PI) / RIBBONS;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const kx = sx * c + px * s;
      const ky = py * s;
      const kz = sz * c + pz * s;
      for (let j = 0; j < 2; j++) {
        const sign = j === 0 ? -1 : 1;
        const vi = (k * RIBBON_CAP + i) * 2 + j;
        b.position[vi * 3] = p.x + sign * kx * half;
        b.position[vi * 3 + 1] = p.y + sign * ky * half;
        b.position[vi * 3 + 2] = p.z + sign * kz * half;
        b.u[vi] = sign;
        b.v[vi] = cumM[i] / 250 + k * 17.3;
        b.alpha[vi] = a;
        // The upper edge of a ribbon is lit by the sky, the lower one is a little in its own shade.
        b.shade[vi] = 0.8 + 0.2 * clamp01(0.5 + 0.5 * sign * ky);
      }
    }
  }
}
