// Where the sun is, and what the sky and light look like for it. Used by the aircraft 3D view.

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Where the sun is among the stars: right ascension and declination, radians. The same low-precision method. */
export function sunAmongStars(ms: number): { ra: number; dec: number } {
  const day = ms / 86_400_000 + 2440587.5 - 2451545.0; // days since J2000
  const L = (280.46 + 0.9856474 * day) % 360;
  const g = rad((357.528 + 0.9856003 * day) % 360);
  const lambda = rad(L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const eps = rad(23.439 - 0.0000004 * day);
  return {
    ra: Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)),
    dec: Math.asin(Math.sin(eps) * Math.sin(lambda)),
  };
}

/** The sun's azimuth (degrees clockwise from north) and elevation above the horizon at a place and time. NOAA's low-precision method, good to about a degree. */
export function sunPosition(date: Date, lat: number, lon: number): { azimuthDeg: number; elevationDeg: number } {
  const day = date.getTime() / 86_400_000 + 2440587.5 - 2451545.0; // days since J2000
  const { ra, dec } = sunAmongStars(date.getTime());
  const gmst = (18.697374558 + 24.06570982441908 * day) % 24;
  const lst = rad(((gmst * 15 + lon) % 360 + 360) % 360);
  const ha = lst - ra;
  const phi = rad(lat);
  const sinEl = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(-Math.sin(ha) * Math.cos(dec), Math.sin(dec) * Math.cos(phi) - Math.cos(dec) * Math.sin(phi) * Math.cos(ha));
  return { azimuthDeg: (deg(az) + 360) % 360, elevationDeg: deg(el) };
}

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const toHex = (c: Rgb) => `#${c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

type Stop = { el: number; sky: string; horizon: string; fog: string; light: string; ambient: number; sunPower: number; imagery: number };

// From night (bottom) to full day (top), by the sun's elevation in degrees.
const STOPS: Stop[] = [
  { el: -18, sky: '#02050d', horizon: '#0a1224', fog: '#050914', light: '#8fa6ff', ambient: 0.35, sunPower: 0, imagery: 0.16 },
  { el: -9, sky: '#0b1630', horizon: '#3a3a6a', fog: '#1a1f3c', light: '#9fb0ff', ambient: 0.5, sunPower: 0, imagery: 0.3 },
  { el: -2, sky: '#1f3566', horizon: '#e0728a', fog: '#a86b86', light: '#ffb089', ambient: 0.8, sunPower: 0.6, imagery: 0.6 },
  { el: 5, sky: '#3d6fb8', horizon: '#ffb673', fog: '#f0c49c', light: '#ffc58a', ambient: 1.1, sunPower: 1.6, imagery: 0.9 },
  { el: 20, sky: '#2f7fe8', horizon: '#b7d3f0', fog: '#adc8e6', light: '#fff1dc', ambient: 1.4, sunPower: 2.2, imagery: 1 },
  { el: 45, sky: '#2f7fe8', horizon: '#a6c8ee', fog: '#9dbce0', light: '#ffffff', ambient: 1.5, sunPower: 2.5, imagery: 1 },
];

export type SunLook = { sky: string; horizon: string; fog: string; light: string; ambient: number; sunPower: number; imagery: number };

/** The sky colours, light and ground brightness for a sun at this elevation. */
export function lookForElevation(el: number): SunLook {
  if (el <= STOPS[0].el) return { ...STOPS[0] };
  const last = STOPS[STOPS.length - 1];
  if (el >= last.el) return { ...last };
  let i = 0;
  while (el > STOPS[i + 1].el) i++;
  const a = STOPS[i];
  const b = STOPS[i + 1];
  const t = (el - a.el) / (b.el - a.el);
  const c = (x: string, y: string) => toHex(mix(hex(x), hex(y), t));
  const n = (x: number, y: number) => x + (y - x) * t;
  return {
    sky: c(a.sky, b.sky),
    horizon: c(a.horizon, b.horizon),
    fog: c(a.fog, b.fog),
    light: c(a.light, b.light),
    ambient: n(a.ambient, b.ambient),
    sunPower: n(a.sunPower, b.sunPower),
    imagery: n(a.imagery, b.imagery),
  };
}
