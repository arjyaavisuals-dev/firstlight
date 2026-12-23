// The Wind layer and its on/off button. The drawing is Aegis Martin's (see src/wind/).
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { WindField } from './wind/wind-field';
import { WindOverlay } from './wind/wind-gl-layer';
import { blendWind, bracketTime, WIND_ATTRIBUTION } from './wind/wind-layer';
import { createSpeedWash } from './wind/wind-speed-wash';

const REFRESH_MS = 10 * 60_000;
const RETRY_MS = 30_000;
const CREDIT = 'wind-credit';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(75_000) });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await res.json()) as T;
}

/** The wind right now, blended from the two forecast frames either side of it. */
async function windNow() {
  const index = await getJson<{ run: string; times: string[] }>('/api/wind');
  const times = index.times.map(t => Date.parse(t));
  const [i, j, w] = bracketTime(times, Date.now());
  const frame = (k: number) =>
    getJson<WindField>(`/api/wind?run=${index.run}&t=${new Date(times[k]!).toISOString()}`);
  const [a, b] = await Promise.all([frame(i), frame(j)]);
  return blendWind(a, b, w);
}

export function addWind(map: MapLibreMap): void {
  let on = true;
  let ready = false;
  let overlay: WindOverlay | null = null;
  let wash: ReturnType<typeof createSpeedWash> | null = null;
  let timer = 0;
  /** Bumped on every start and stop, so an answer to an older request is ignored. */
  let turn = 0;

  function credit(): void {
    if (!on) {
      if (map.getLayer(CREDIT)) map.removeLayer(CREDIT);
      if (map.getSource(CREDIT)) map.removeSource(CREDIT);
      return;
    }
    if (!map.getSource(CREDIT)) {
      map.addSource(CREDIT, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        attribution: WIND_ATTRIBUTION,
      });
    }
    if (!map.getLayer(CREDIT)) map.addLayer({ id: CREDIT, type: 'circle', source: CREDIT });
  }

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    if (!on || !ready) return;
    const mine = ++turn;
    let delay = RETRY_MS;
    try {
      const field = await windNow();
      if (mine !== turn) return;
      overlay?.setField(field);
      wash?.set(field);
      delay = REFRESH_MS;
    } catch (e) {
      if (mine !== turn) return;
      console.warn('[wind]', e);
    }
    timer = window.setTimeout(() => void load(), delay);
  }

  function start(): void {
    overlay = new WindOverlay(map);
    wash = createSpeedWash(map);
    credit();
    void load();
  }

  function stop(): void {
    turn++;
    window.clearTimeout(timer);
    overlay?.remove();
    overlay = null;
    wash?.remove();
    wash = null;
    credit();
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready && on) credit();
  });

  const button = document.createElement('button');
  button.id = 'wind';
  button.type = 'button';
  button.textContent = 'Wind';
  button.setAttribute('aria-pressed', 'true');
  button.addEventListener('click', () => {
    if (ready && !map.isStyleLoaded()) return; // mid look switch: try again in a moment
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    if (!ready) return;
    if (on) start();
    else stop();
  });
  document.body.append(button);
}
