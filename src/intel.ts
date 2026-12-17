// The readout above the data layers panel. Every value in it is live.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './intel.css';

export type Feeds = {
  planesOn: boolean;
  windOn: boolean;
  /** null until the first answer has arrived. */
  total: number | null;
  military: number;
  peak: number | null;
};

/** Rough boxes, first match wins: [name, south, north, west, east]. */
const SECTORS: [string, number, number, number, number][] = [
  ['Antarctica', -90, -60, -180, 180],
  ['Arctic', 70, 90, -180, 180],
  ['South Asia', 5, 37, 60, 97],
  ['Middle East', 12, 42, 34, 60],
  ['Europe', 36, 70, -11, 40],
  ['East Asia', 18, 54, 97, 146],
  ['Southeast Asia', -11, 18, 92, 141],
  ['Northern Asia', 37, 70, 40, 180],
  ['Africa', -35, 36, -18, 52],
  ['North America', 14, 70, -168, -52],
  ['South America', -56, 14, -82, -34],
  ['Oceania', -48, -10, 112, 180],
];

const sector = (lat: number, lng: number) =>
  SECTORS.find(([, s, n, w, e]) => lat >= s && lat <= n && lng >= w && lng <= e)?.[0] ?? 'Open ocean';

const two = (n: number) => String(n).padStart(2, '0');

/** Degrees, minutes, seconds. */
function dms(value: number, positive: string, negative: string): string {
  const all = Math.round(Math.abs(value) * 3600);
  return `${Math.floor(all / 3600)}°${two(Math.floor(all / 60) % 60)}'${two(all % 60)}"${value < 0 ? negative : positive}`;
}

export function createIntel(map: MapLibreMap) {
  const started = Date.now();
  const el = document.createElement('div');
  el.className = 'intel';
  el.innerHTML = `
    <p class="intel-mark">Open source // Unclassified // Public feeds</p>
    <p>ADS-B + GFS · Session <span data-f="session"></span></p>
    <strong data-f="view"></strong>
    <h3>Summary</h3>
    <p class="intel-summary" data-f="summary"></p>
    <dl>
      <dt>Sector</dt><dd data-f="sector"></dd>
      <dt>Position</dt><dd data-f="pos"></dd>
      <dt>Zoom</dt><dd data-f="zoom"></dd>
      <dt>UTC</dt><dd data-f="utc"></dd>
      <dt>Solar time</dt><dd data-f="solar"></dd>
    </dl>`;
  const field = (name: string) => el.querySelector<HTMLElement>(`[data-f="${name}"]`)!;

  function update(feeds: Feeds): void {
    const now = new Date();
    const { lng, lat } = map.getCenter().wrap();
    const view = document.querySelector('#looks .readout b')?.textContent ?? '';
    const area = sector(lat, lng);
    const up = Math.floor((now.getTime() - started) / 1000);

    const air = !feeds.planesOn
      ? 'Air picture on standby.'
      : feeds.total === null
        ? 'Acquiring air traffic.'
        : `${feeds.total.toLocaleString('en-US')} aircraft tracked worldwide, ${feeds.military.toLocaleString('en-US')} military.`;
    const wind = !feeds.windOn
      ? 'Wind layer on standby.'
      : feeds.peak === null
        ? 'Acquiring wind field.'
        : `Peak surface wind ${feeds.peak} m/s.`;

    field('session').textContent = `${two(Math.floor(up / 3600))}:${two(Math.floor(up / 60) % 60)}:${two(up % 60)}`;
    field('view').textContent = view;
    field('summary').textContent = `Observing ${area}. ${air} ${wind}`;
    field('sector').textContent = area;
    field('pos').textContent = `${dms(lat, 'N', 'S')} ${dms(lng, 'E', 'W')}`;
    field('zoom').textContent = map.getZoom().toFixed(2);
    field('utc').textContent = `${now.toISOString().slice(0, 19).replace('T', ' ')}Z`;
    // Local time by the sun at the centre of the view: 15 degrees of longitude to the hour.
    field('solar').textContent = new Date(now.getTime() + lng * 240_000).toISOString().slice(11, 19);
  }

  return { el, update };
}
