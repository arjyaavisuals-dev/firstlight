// Two layers from Aegis Martin's Explore group (MIT License):
// src/components/ExploreLayers.tsx.
//
// World radio: a purple dot for each geolocated internet radio station (api/radio.ts).
// Tap dots and a small player lists the stations there. Sat passes: when the ISS,
// Tiangong and Hubble next rise over a place, from api/passes.ts.
import type { LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import './explore.css';
import type { SignalState } from './temperature-legend';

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

/** A panel built from text nodes: nothing from a feed is ever read as markup. */
function panel(className: string): HTMLElement {
  const el = document.createElement('section');
  el.className = `explore-panel ${className}`;
  el.hidden = true;
  document.body.append(el);
  return el;
}

const line = (className: string, text: string): HTMLElement => {
  const el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  return el;
};

/* ── World radio ─────────────────────────────────────────────────────────────────────────────── */

const RADIO_LAYER: LayerSpecification = {
  id: 'radio-dot',
  type: 'circle',
  source: 'radio',
  paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 2.2, 6, 4, 10, 6],
    'circle-color': '#b388ff',
    'circle-stroke-width': 1,
    'circle-stroke-color': '#06060c',
  },
};

export function addRadio(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let data: GeoJSON.FeatureCollection | null = null;
  let loading = false;
  let timer = 0;

  const box = panel('radio-panel');
  const title = line('explore-title', 'World radio');
  const now = line('explore-now', '');
  const audio = document.createElement('audio');
  audio.controls = true;
  audio.hidden = true;
  const list = document.createElement('ul');
  list.className = 'explore-list';
  const hint = line('explore-hint', 'Tap a purple dot to hear stations there.');
  box.append(title, now, audio, hint, list);

  const failed = (name: string) => {
    now.textContent = `Cannot play: ${name}`;
  };
  function play(station: Station): void {
    now.textContent = `♪ ${station.name}`;
    audio.hidden = false;
    audio.src = station.url;
    audio.play().catch(() => failed(station.name));
    audio.onerror = () => failed(station.name);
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
    if (data) {
      ensure();
      report('radio', 'ok', data.features.length);
      return;
    }
    if (loading) return;
    loading = true;
    try {
      const res = await fetch('/api/radio', { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as GeoJSON.FeatureCollection;
      if (!Array.isArray(body.features) || !body.features.length) throw new Error('no stations');
      data = body;
      if (on) {
        ensure();
        report('radio', 'ok', body.features.length);
      }
    } catch (e) {
      console.warn('[radio]', e);
      if (on) {
        report('radio', 'fail');
        timer = window.setTimeout(() => void load(), RETRY_MS);
      }
    } finally {
      loading = false;
    }
  }

  map.once('style.load', () => {
    ready = true;
    if (on) void load();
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
    list.replaceChildren(
      ...[...found.values()].slice(0, 30).map(station => {
        const item = document.createElement('li');
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.textContent = station.name;
        const where = document.createElement('span');
        where.textContent = ` ${[station.country, station.tags].filter(Boolean).join(' · ')}`;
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
      report('radio', 'load');
      void load();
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

  const box = panel('passes-panel');
  const where = line('explore-hint', '');
  const actions = document.createElement('div');
  actions.className = 'explore-actions';
  const mine = document.createElement('button');
  mine.type = 'button';
  mine.textContent = 'My location';
  const centre = document.createElement('button');
  centre.type = 'button';
  centre.textContent = 'Map centre';
  actions.append(mine, centre);
  const rows = document.createElement('div');
  box.append(line('explore-title', 'Satellite passes · 48 h'), where, actions, rows);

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
        where.textContent = 'Location not allowed, using map centre';
        fromCentre();
      },
    ),
  );
  centre.addEventListener('click', fromCentre);

  const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

  async function refresh(): Promise<void> {
    if (!place) return;
    const mineRun = ++run;
    where.textContent = `${place.label} (${place.lat.toFixed(1)}, ${place.lng.toFixed(1)})`;
    rows.replaceChildren(line('explore-hint', 'Loading…'));
    report('passes', 'load');
    try {
      const res = await fetch(`/api/passes?lat=${place.lat}&lng=${place.lng}`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { passes: PassRow[] };
      if (mineRun !== run) return;
      if (!body.passes.length) {
        rows.replaceChildren(line('explore-hint', 'No passes above 10° here.'));
      } else {
        rows.replaceChildren(
          ...body.passes.map(r => {
            const item = document.createElement('div');
            item.className = 'explore-pass';
            const minutes = Math.max(1, Math.round((Date.parse(r.end) - Date.parse(r.start)) / 60_000));
            item.append(
              line('explore-pass-name', r.name),
              line('', `${time(r.start)} · ${minutes} min`),
              line('explore-hint', `From ${r.from} · up to ${r.maxElevation}°`),
            );
            if (r.visible) item.append(line('explore-visible', 'Visible to the eye, if clear'));
            return item;
          }),
        );
      }
      report('passes', 'ok', body.passes.length);
    } catch (e) {
      console.warn('[passes]', e);
      if (mineRun !== run) return;
      rows.replaceChildren(line('explore-hint', 'Orbit data unavailable.'));
      report('passes', 'fail');
    }
  }

  layerButton('passes', 'Sat passes', on => {
    box.hidden = !on;
    if (on) fromCentre();
    else run++;
  });
}
