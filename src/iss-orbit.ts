// Where the International Space Station is between two fixes.
//
// A fix gives a place, a height and a direction of travel over the ground. The station
// follows a near-circular orbit, so from a fix it flies a great circle at a steady rate while
// the Earth turns beneath it. That is good to a few degrees over the 30 minutes between
// refreshes, and every refresh puts it back on its true place.

export type Fix = { lat: number; lon: number; altKm: number; heading: number; t: number };
export type Vec = [number, number, number];

export const EARTH_KM = 6371;
/** Earth's turn, radians per second. */
export const EARTH_RATE = 7.292115e-5;
/** The ISS's speed in space, km/s: what holds it up at this height. */
const GM = 398600.4418;

const rad = (d: number) => (d * Math.PI) / 180;
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const n = Math.hypot(...a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};

/** Turn about the pole by angle a: the frame the stars stand still in, against the ground. */
const spin = (v: Vec, a: number): Vec => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a), v[2]];

/** Earth's turn, from a fixed starting time, as an angle. */
export const earthAngle = (tMs: number) => EARTH_RATE * (tMs / 1000);

export type Orbit = {
  t0: number;
  /** Position of the fix and its direction, unit vectors in the star frame. */
  p: Vec;
  d: Vec;
  /** Distance from Earth's centre, km, and the angular rate, radians per second. */
  radius: number;
  rate: number;
};

export function makeOrbit(fix: Fix): Orbit {
  const lat = rad(fix.lat);
  const lon = rad(fix.lon);
  const h = rad(fix.heading);
  const radius = EARTH_KM + fix.altKm;
  const p: Vec = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  const east: Vec = [-Math.sin(lon), Math.cos(lon), 0];
  const north: Vec = [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)];
  const ground = unit([east[0] * Math.sin(h) + north[0] * Math.cos(h), east[1] * Math.sin(h) + north[1] * Math.cos(h), east[2] * Math.sin(h) + north[2] * Math.cos(h)]);
  // The ground track is the motion against a turning Earth. Add the Earth's own motion at this
  // spot to get the motion in space, then keep its direction only: the speed is set by the height.
  const speed = Math.sqrt(GM / radius);
  const w: Vec = [-EARTH_RATE * radius * p[1], EARTH_RATE * radius * p[0], 0];
  const dw = dot(ground, w);
  const s = -dw + Math.sqrt(dw * dw - dot(w, w) + speed * speed);
  const inSpace = unit([ground[0] * s + w[0], ground[1] * s + w[1], ground[2] * s + w[2]]);
  // Make the direction exactly sideways to the position.
  const d = unit(cross(cross(p, inSpace), p));
  const a0 = earthAngle(fix.t);
  return { t0: fix.t, p: spin(p, a0), d: spin(d, a0), radius, rate: speed / radius };
}

/** Position and direction in the star frame at time tMs, unit vectors. */
export function inertialAt(o: Orbit, tMs: number): { p: Vec; d: Vec } {
  const a = o.rate * ((tMs - o.t0) / 1000);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return {
    p: [o.p[0] * c + o.d[0] * s, o.p[1] * c + o.d[1] * s, o.p[2] * c + o.d[2] * s],
    d: [o.d[0] * c - o.p[0] * s, o.d[1] * c - o.p[1] * s, o.d[2] * c - o.p[2] * s],
  };
}

/** The station over the ground at time tMs. */
export function groundAt(o: Orbit, tMs: number): { lat: number; lon: number; altKm: number } {
  const [x, y, z] = spin(inertialAt(o, tMs).p, -earthAngle(tMs));
  let lon = (Math.atan2(y, x) * 180) / Math.PI;
  lon = ((lon + 540) % 360) - 180;
  return { lat: (Math.asin(Math.max(-1, Math.min(1, z))) * 180) / Math.PI, lon, altKm: o.radius - EARTH_KM };
}

/** The ground track from fromMs to toMs, longitudes continuous so a line crosses the date line. */
export function groundTrack(o: Orbit, fromMs: number, toMs: number, stepS = 60): [number, number][] {
  const out: [number, number][] = [];
  let prev: number | null = null;
  let offset = 0;
  for (let t = fromMs; t <= toMs + 1; t += stepS * 1000) {
    const g = groundAt(o, t);
    if (prev !== null) {
      if (g.lon - prev > 180) offset -= 360;
      else if (g.lon - prev < -180) offset += 360;
    }
    prev = g.lon;
    out.push([g.lon + offset, g.lat]);
  }
  return out;
}
