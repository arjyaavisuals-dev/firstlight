// The route of an escort mission: the great circle between two places, and where a plane that has
// flown a given distance along it is, and which way it points. Pure maths, nothing here touches
// the map, so it can be tested.
import type { Pose } from './plane-3d-camera';

export type LatLng = { lat: number; lng: number };

const EARTH_RADIUS_M = 6_371_008.8;
const DEG = Math.PI / 180;

/** Two ends closer than this are, for a flight, the same place. */
export const MIN_ROUTE_M = 20_000;
/** This close to the end the heading is the arrival course, not a bearing to a point almost underfoot. */
const ARRIVAL_M = 50;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;
const sound = (p: LatLng) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90;

/** The distance between two places along the surface, in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const p1 = a.lat * DEG;
  const p2 = b.lat * DEG;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(((b.lng - a.lng) * DEG) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The bearing to leave `a` on to fly the great circle to `b`, degrees clockwise from north. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const p1 = a.lat * DEG;
  const p2 = b.lat * DEG;
  const dl = (b.lng - a.lng) * DEG;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return wrap360(Math.atan2(y, x) / DEG);
}

/** The place a `fraction` (0..1) of the way along the great circle from `a` to `b`. */
export function pointAlong(a: LatLng, b: LatLng, fraction: number): LatLng {
  const f = clamp(fraction, 0, 1);
  const d = distanceM(a, b) / EARTH_RADIUS_M;
  const s = Math.sin(d);
  // The same place, or two opposite ones, which have no single great circle between them.
  if (!(s > 1e-9)) return { lat: a.lat, lng: a.lng };
  const p1 = a.lat * DEG;
  const p2 = b.lat * DEG;
  const l1 = a.lng * DEG;
  const l2 = b.lng * DEG;
  const k1 = Math.sin((1 - f) * d) / s;
  const k2 = Math.sin(f * d) / s;
  const x = k1 * Math.cos(p1) * Math.cos(l1) + k2 * Math.cos(p2) * Math.cos(l2);
  const y = k1 * Math.cos(p1) * Math.sin(l1) + k2 * Math.cos(p2) * Math.sin(l2);
  const z = k1 * Math.sin(p1) + k2 * Math.sin(p2);
  return { lat: Math.atan2(z, Math.hypot(x, y)) / DEG, lng: Math.atan2(y, x) / DEG };
}

export type Route = {
  from: LatLng;
  to: LatLng;
  /** Along the great circle, metres. */
  lengthM: number;
  /** The plane after flying `distM` along the route, at `altM`: where it is and which way it points. */
  poseAt(distM: number, altM: number): Pose;
};

/** The great-circle route between two places, or null if an end is not a place or the ends are too close. */
export function createRoute(from: LatLng, to: LatLng): Route | null {
  if (!sound(from) || !sound(to)) return null;
  const lengthM = distanceM(from, to);
  if (!(lengthM >= MIN_ROUTE_M)) return null;
  // The course the plane arrives on: the way back from the end, turned round.
  const arrival = wrap360(bearingDeg(to, from) + 180);
  return {
    from,
    to,
    lengthM,
    poseAt(distM, altM) {
      const d = clamp(Number.isFinite(distM) ? distM : 0, 0, lengthM);
      const here = d <= 0 ? from : d >= lengthM ? to : pointAlong(from, to, d / lengthM);
      const heading = lengthM - d > ARRIVAL_M ? bearingDeg(here, to) : arrival;
      return { lng: here.lng, lat: here.lat, altM, headingDeg: heading };
    },
  };
}
