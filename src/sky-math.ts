// The maths of the sky behind the globe: where the camera points among the stars, and how each
// star looks. Star appearance is ported from Bilawal-gods-eye (src/sky/stars.js, MIT licence,
// copyright (c) 2026 Bilawal Sidhu). See THIRD_PARTY_NOTICES.md.

export type Vec3 = [number, number, number];
export type CameraBasis = { forward: Vec3; right: Vec3; up: Vec3 };

const DEG = Math.PI / 180;

/** Greenwich mean sidereal time, in radians: how far the Earth has turned among the stars. */
export function siderealAngle(ms: number): number {
  const days = ms / 86_400_000 + 2_440_587.5 - 2_451_545;
  const deg = (280.46061837 + 360.98564736629 * days) % 360;
  return (deg < 0 ? deg + 360 : deg) * DEG;
}

/** The camera's axes among the stars (ICRF/J2000), for a map looking at `lng`, `lat`. */
export function cameraBasis(lng: number, lat: number, bearing: number, pitch: number, ms: number): CameraBasis {
  // The longitude among the stars of the place under the camera.
  return viewAxes(lng + siderealAngle(ms) / DEG, lat, bearing, pitch);
}

/** The camera's axes in the frame `lng` is measured in: Earth-fixed for a map longitude. */
export function viewAxes(lng: number, lat: number, bearing: number, pitch: number): CameraBasis {
  const l = lng * DEG;
  const f = lat * DEG;
  const b = bearing * DEG;
  const p = pitch * DEG;
  const out: Vec3 = [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)];
  const east: Vec3 = [-Math.sin(l), Math.cos(l), 0];
  const north: Vec3 = [-Math.sin(f) * Math.cos(l), -Math.sin(f) * Math.sin(l), Math.cos(f)];
  const mix = (a: Vec3, s: number, c: Vec3, t: number): Vec3 => [a[0] * s + c[0] * t, a[1] * s + c[1] * t, a[2] * s + c[2] * t];
  const heading = mix(north, Math.cos(b), east, Math.sin(b));
  return {
    right: mix(east, Math.cos(b), north, -Math.sin(b)),
    forward: mix(out, -Math.cos(p), heading, Math.sin(p)),
    up: mix(heading, Math.cos(p), out, Math.sin(p)),
  };
}

const LIMIT_MAGNITUDE = 6.5;
const MIN_SIGMA = 0.55;
const MAX_SIGMA = 1.35;
const MIN_ALPHA = 0.22;
/** How much of a star's colour is kept: saturated dots read as markers on the globe. */
const SATURATION = 0.55;
/** Floats per star: direction, size, colour, opacity. */
export const STAR_FLOATS = 8;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** The colour of a star of colour index B−V: its black body hue, mostly whitened. */
function colour(bv: number): Vec3 {
  const index = clamp(Number.isFinite(bv) ? bv : 0.6, -0.4, 2);
  const t = (4600 * (1 / (0.92 * index + 1.7) + 1 / (0.92 * index + 0.62))) / 100;
  const red = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const green = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const blue = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const rgb = [red, green, blue].map(c => 1 - SATURATION + (SATURATION * clamp(c, 0, 255)) / 255);
  const peak = Math.max(...rgb);
  return [rgb[0]! / peak, rgb[1]! / peak, rgb[2]! / peak];
}

/** The catalogue's flat [raDeg, decDeg, magnitude, B−V, …] as vertex data. */
export function starVertices(stars: number[]): Float32Array {
  const out = new Float32Array((stars.length / 4) * STAR_FLOATS);
  for (let i = 0; i < stars.length / 4; i++) {
    const [ra, dec, magnitude, bv] = stars.slice(i * 4, i * 4 + 4) as [number, number, number, number];
    // The square root of the true flux, so bright stars don't turn into discs.
    const brightness = 10 ** (-0.2 * (Math.min(magnitude, LIMIT_MAGNITUDE) - LIMIT_MAGNITUDE));
    out.set(
      [
        Math.cos(dec * DEG) * Math.cos(ra * DEG),
        Math.cos(dec * DEG) * Math.sin(ra * DEG),
        Math.sin(dec * DEG),
        clamp(MIN_SIGMA * brightness ** 0.3, MIN_SIGMA, MAX_SIGMA),
        ...colour(bv),
        clamp(MIN_ALPHA * brightness, MIN_ALPHA, 1),
      ],
      i * STAR_FLOATS,
    );
  }
  return out;
}
