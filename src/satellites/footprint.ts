// What a satellite can see on the ground, on the WGS84 ellipsoid.
// Ideas from Bilawal-gods-eye (footprint) and aegismartin (lens view below).
const A = 6378.137, F = 1 / 298.257223563, B = A * (1 - F), E2 = F * (2 - F);
const RAD = Math.PI / 180, MEAN_R = 6371.0088;

export type Satellite = { lat: number; lng: number; km: number }; // geodetic, as satellite.js gives it
export type Point = { lat: number; lng: number };
type V = [number, number, number];

const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function frame({ lat, lng, km }: Satellite) {
  const p = lat * RAD, l = lng * RAD;
  const n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  const pos: V = [(n + km) * Math.cos(p) * Math.cos(l), (n + km) * Math.cos(p) * Math.sin(l), (n * (1 - E2) + km) * Math.sin(p)];
  const east: V = [-Math.sin(l), Math.cos(l), 0];
  const north: V = [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)];
  const up: V = [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
  return { pos, east, north, up };
}

/** Where a ray meets the ground: `offNadir` from straight down, toward `azimuth` from north. Null if it misses. */
export function hit(sat: Satellite, offNadir: number, azimuth: number): (Point & { elevation: number }) | null {
  const { pos, east, north, up } = frame(sat);
  const s = Math.sin(offNadir * RAD), c = Math.cos(offNadir * RAD);
  const d = [0, 1, 2].map(i => s * (Math.cos(azimuth * RAD) * north[i]! + Math.sin(azimuth * RAD) * east[i]!) - c * up[i]!) as V;
  // Scale the ellipsoid into a unit sphere and solve |P + tD| = 1.
  const P: V = [pos[0] / A, pos[1] / A, pos[2] / B], D: V = [d[0] / A, d[1] / A, d[2] / B];
  const a = dot(D, D), b = 2 * dot(P, D), q = b * b - 4 * a * (dot(P, P) - 1);
  if (q < 0) return null;
  const t = (-b - Math.sqrt(q)) / (2 * a);
  if (t < 0) return null;
  const g = [0, 1, 2].map(i => pos[i]! + t * d[i]!) as V;
  const lat = Math.atan2(g[2], (1 - E2) * Math.hypot(g[0], g[1]));
  const lng = Math.atan2(g[1], g[0]);
  const normal: V = [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
  const elevation = Math.asin(Math.max(-1, Math.min(1, -dot(d, normal)))) / RAD;
  return { lat: lat / RAD, lng: lng / RAD, elevation };
}

/** The widest ray toward `azimuth`, up to `limit`, that still meets the ground at `minElevation` or higher. */
function widest(sat: Satellite, azimuth: number, limit: number, minElevation: number) {
  let low = 0, high = limit;
  const ok = (angle: number) => {
    const h = hit(sat, angle, azimuth);
    return h !== null && h.elevation >= minElevation;
  };
  if (ok(limit)) return hit(sat, limit, azimuth)!;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (ok(mid)) low = mid;
    else high = mid;
  }
  return hit(sat, low, azimuth)!;
}

/** The ring a lens or sensor cone covers. Past the limb it stops at the horizon. */
export const cone = (sat: Satellite, halfAngle: number, steps = 90) =>
  Array.from({ length: steps }, (_, i) => widest(sat, (i * 360) / steps, halfAngle, 0));

/** Everywhere that sees the satellite at `minElevation` degrees or higher. */
export const coverage = (sat: Satellite, minElevation = 0, steps = 90) =>
  Array.from({ length: steps }, (_, i) => widest(sat, (i * 360) / steps, 89.9, minElevation));

/** Distance over the ground, km (great circle on the mean radius). */
export function groundKm(a: Point, b: Point): number {
  const h = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lng - a.lng) * RAD) / 2) ** 2;
  return 2 * MEAN_R * Math.asin(Math.sqrt(h));
}

/** Ground width across the direction of travel for a lens `fov` degrees wide. */
export const widthKm = (sat: Satellite, fov: number, heading: number) =>
  groundKm(widest(sat, heading - 90, fov / 2, 0), widest(sat, heading + 90, fov / 2, 0));
