// Latitude and longitude to an MGRS grid reference at 10 m (WGS84), as "17R NJ 8062 5196".
const BANDS = 'CDEFGHJKLMNPQRSTUVWX';
const COLUMNS = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'];
const ROWS = 'ABCDEFGHJKLMNPQRSTUV';
const RAD = Math.PI / 180;

/** Null near the poles, which MGRS covers with another system. */
export function toMGRS(lat: number, lon: number): string | null {
  if (!(lat >= -80 && lat < 84)) return null;
  const lng = ((((lon + 180) % 360) + 360) % 360) - 180;
  let zone = Math.floor((lng + 180) / 6) + 1;
  if (lat >= 56 && lat < 64 && lng >= 3 && lng < 12) zone = 32; // Norway
  if (lat >= 72 && lng >= 0 && lng < 42) zone = lng < 9 ? 31 : lng < 21 ? 33 : lng < 33 ? 35 : 37; // Svalbard

  // Universal Transverse Mercator.
  const a = 6378137;
  const e2 = 0.00669437999014;
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;
  const phi = lat * RAD;
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = ep2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * (lng - ((zone - 1) * 6 - 180 + 3)) * RAD;
  const M = a * (
    (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi
    - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi)
    + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi)
    - ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi)
  );
  const east = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
  let north = k0 * (M + N * Math.tan(phi) * (A ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24
    + ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720));
  if (lat < 0) north += 10000000;

  const band = BANDS[Math.min(19, Math.floor((lat + 80) / 8))];
  const column = COLUMNS[(zone - 1) % 3][Math.floor(east / 100000) - 1];
  const row = ROWS[(Math.floor(north / 100000) + (zone % 2 === 0 ? 5 : 0)) % 20];
  const digits = (v: number) => String(Math.floor((v % 100000) / 10)).padStart(4, '0');
  return `${zone}${band} ${column}${row} ${digits(east)} ${digits(north)}`;
}
