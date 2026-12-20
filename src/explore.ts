// Two layers from Aegis Martin's Explore group (MIT License):
// src/components/ExploreLayers.tsx, with its sizes, colours and wording.
//
// World radio: a purple dot for each geolocated internet radio station (api/radio.ts).
// Tap dots and a small player lists the stations there. Sat passes: when the ISS,
// Tiangong and Hubble next rise over a place, from api/passes.ts.
import type { LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import './explore.css';
import type { SignalState } from './temperature-legend';

const REFRESH_MS = 30 * 60_000;
const RETRY_MS = 30_000;

type Station = { id: string; name: string; url: string; country: string; tags: string };
type PassRow = { name: string; start: string; end: string; maxElevation: number; from: string; visible: boolean };

const report = (key: 'radio' | 'passes', state: SignalState, count = 0) =>
  window.dispatchEvent(new CustomEvent('layer-status', { detail: { key, state, count } }));

function layerButton(id: string, label: string, toggle: (on: boolean) => void): void {
  const button = document.createElement('button');
  button.id = id;
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('aria-pressed', 'false');
  let on = false;
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    toggle(on);
  });
  document.body.append(button);
}

/** A panel; everything in it is built from text nodes, so feed text is never read as markup. */
function panel(className: string): HTMLElement {
  const el = document.createElement('section');
  el.className = `am-panel ${className}`;
  el.hidden = true;
  document.body.append(el);
  return el;
}

const div = (className: string, text = ''): HTMLDivElement => {
  const el = document.createElement('div');
  if (className) el.className = className;
  el.textContent = text;
  return el;
};

/* ── World radio ─────────────────────────────────────────────────────────────────────────────── */

const RADIO_LAYER: LayerSpecification = {
  id: 'radio-dot',
  type: 'circle',
  source: 'radio',
  paint: { 'circle-radius': 4, 'circle-color': '#b388ff', 'circle-stroke-width': 1, 'circle-stroke-color': '#06060c' },
};

export function addRadio(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let data: GeoJSON.FeatureCollection | null = null;
  let status = 'loading…';
  let timer = 0;

  const box = panel('am-radio');
  const head = div('am-head');
  const now = div('am-now');
  now.hidden = true;
  const audio = document.createElement('audio');
  audio.controls = true;
  audio.hidden = true;
  const list = document.createElement('ul');
  list.className = 'am-list';
  list.hidden = true;
  const hint = div('am-line am-dim', 'Tap a purple dot to hear stations there.');
  box.append(head, now, audio, list, hint);

  const heading = () => {
    head.textContent = `World radio · ${status}${/^\d+$/.test(status) ? ' stations' : ''}`;
  };
  heading();

  const failed = (name: string) => {
    now.textContent = `Cannot play: ${name}`;
  };
  function play(station: Station): void {
    now.hidden = false;
    now.textContent = `♪ ${station.name}`;
    audio.hidden = false;
    audio.src = station.url;
    audio.onerror = () => failed(station.name);
    audio.play().catch(() => failed(station.name));
  }

  function ensure(): void {
    try {
      if (!on || !data || !map.getStyle()) return;
      if (!map.getSource('radio')) {
        map.addSource('radio', {
          type: 'geojson',
          data,
          attribution: 'Radio: <a href="https://www.radio-browser.info" target="_blank" rel="noopener">Radio Browser</a>',
        });
      }
      const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
      if (!map.getLayer(RADIO_LAYER.id)) map.addLayer(RADIO_LAYER, before);
    } catch {
      /* the style is not ready; style.load tries again */
    }
  }

  function remove(): void {
    try {
      if (map.getLayer(RADIO_LAYER.id)) map.removeLayer(RADIO_LAYER.id);
      if (map.getSource('radio')) map.removeSource('radio');
    } catch {
      /* the map is already gone */
    }
  }

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    try {
      const res = await fetch('/api/explore?layer=radio', { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as GeoJSON.FeatureCollection;
      if (!Array.isArray(body.features) || !body.features.length) throw new Error('no stations');
      data = body;
      status = String(body.features.length);
      heading();
      if (!on) return;
      ensure();
      (map.getSource('radio') as { setData(d: GeoJSON.FeatureCollection): void } | undefined)?.setData(body);
      report('radio', 'ok', body.features.length);
      timer = window.setTimeout(() => void load(), REFRESH_MS);
    } catch (e) {
      console.warn('[radio]', e);
      if (!on) return;
      status = 'unavailable, retrying';
      heading();
      report('radio', 'fail');
      timer = window.setTimeout(() => void load(), RETRY_MS);
    }
  }

  function start(): void {
    status = data ? String(data.features.length) : 'loading…';
    heading();
    if (!data) report('radio', 'load');
    ensure();
    void load();
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready && on) ensure();
  });
  map.on('mousemove', e => {
    if (!on || !map.getLayer(RADIO_LAYER.id)) return;
    const hit = map.queryRenderedFeatures(e.point, { layers: [RADIO_LAYER.id] }).length > 0;
    map.getCanvas().style.cursor = hit ? 'pointer' : '';
  });
  map.on('click', e => {
    if (!on || !map.getLayer(RADIO_LAYER.id)) return;
    // A finger-sized box, so small dots can be tapped.
    const hits = map.queryRenderedFeatures(
      [
        [e.point.x - 10, e.point.y - 10],
        [e.point.x + 10, e.point.y + 10],
      ] as [[number, number], [number, number]],
      { layers: [RADIO_LAYER.id] },
    );
    if (!hits.length) return;
    const found = new Map(hits.map(h => [h.properties.id as string, h.properties as unknown as Station]));
    hint.hidden = true;
    list.hidden = false;
    list.replaceChildren(
      ...[...found.values()].slice(0, 30).map(station => {
        const item = document.createElement('li');
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.append(`${station.name} `);
        const where = document.createElement('span');
        where.textContent = [station.country, station.tags].filter(Boolean).join(' · ');
        pick.append(where);
        pick.addEventListener('click', () => play(station));
        item.append(pick);
        return item;
      }),
    );
  });

  layerButton('radio', 'World radio', next => {
    on = next;
    box.hidden = !on;
    if (!ready) return;
    if (on) {
      start();
    } else {
      window.clearTimeout(timer);
      audio.pause();
      map.getCanvas().style.cursor = '';
      remove();
    }
  });
}

/* ── Satellite passes ────────────────────────────────────────────────────────────────────────── */

export function addPasses(map: MapLibreMap): void {
  let place: { lat: number; lng: number; label: string } | null = null;
  let run = 0;

  const box = panel('am-passes');
  const where = div('am-line am-dim');
  const actions = div('am-actions');
  const mine = document.createElement('button');
  mine.type = 'button';
  mine.textContent = 'My location';
  const centre = document.createElement('button');
  centre.type = 'button';
  centre.textContent = 'Map centre';
  actions.append(mine, centre);
  const rows = document.createElement('div');
  box.append(div('am-head', 'Satellite passes · 48 h'), where, actions, rows);

  // One decimal place (about 10 km) is plenty for pass times, and is all that is sent.
  const at = (lat: number, lng: number, label: string) => {
    place = { lat: Math.round(lat * 10) / 10, lng: Math.round(lng * 10) / 10, label };
    void refresh();
  };
  const fromCentre = () => {
    const c = map.getCenter();
    at(c.lat, ((c.lng + 540) % 360) - 180, 'Map centre');
  };
  mine.addEventListener('click', () =>
    navigator.geolocation?.getCurrentPosition(
      p => at(p.coords.latitude, p.coords.longitude, 'My location'),
      () => {
        if (place) {
          place.label = 'Location not allowed, using map centre';
          where.textContent = `${place.label} (${place.lat.toFixed(1)}, ${place.lng.toFixed(1)})`;
        }
      },
    ),
  );
  centre.addEventListener('click', fromCentre);

  const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

  async function refresh(): Promise<void> {
    if (!place) return;
    const mineRun = ++run;
    where.textContent = `${place.label} (${place.lat.toFixed(1)}, ${place.lng.toFixed(1)})`;
    rows.replaceChildren(div('am-msg', 'Loading…'));
    report('passes', 'load');
    try {
      const res = await fetch(`/api/explore?layer=passes&lat=${place.lat}&lng=${place.lng}`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { passes: PassRow[] };
      if (mineRun !== run) return;
      if (!body.passes.length) {
        rows.replaceChildren(div('am-msg', 'No passes above 10° here.'));
      } else {
        rows.replaceChildren(
          ...body.passes.map(r => {
            const item = div('am-pass');
            const minutes = Math.max(1, Math.round((Date.parse(r.end) - Date.parse(r.start)) / 60_000));
            item.append(
              div('am-pass-name', r.name),
              div('', `${time(r.start)} · ${minutes} min`),
              div('am-pass-from', `From ${r.from} · up to ${r.maxElevation}°`),
            );
            if (r.visible) item.append(div('am-pass-visible', 'Visible to the eye, if clear'));
            return item;
          }),
        );
      }
      report('passes', 'ok', body.passes.length);
    } catch (e) {
      console.warn('[passes]', e);
      if (mineRun !== run) return;
      rows.replaceChildren(div('am-msg', 'Orbit data unavailable.'));
      report('passes', 'fail');
    }
  }

  layerButton('passes', 'Sat passes', on => {
    box.hidden = !on;
    if (on) fromCentre();
    else run++;
  });
}
