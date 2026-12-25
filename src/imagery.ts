// The Recent imagery layer: pick an area, see the days Sentinel-2 and Landsat saw it,
// and lay one day's picture over the globe. The addresses and the list of days are in
// imagery-catalog.ts, ported from God's Eye View (MIT License). Keyless, and the browser
// asks NASA itself, so no Vercel function is used.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './imagery.css';
import {
  boxFrom, groupDays, isClear, LOOKBACK_DAYS, parseScenes, RECENT_DAYS, searchUrl, snapshotUrl, SOURCES, tileUrls,
  type Box, type Day, type Source,
} from './imagery-catalog';
import type { SignalState } from './temperature-legend';

const ID = 'imagery';
const AREA = 'imagery-area';
/** Below this zoom the 30 m tiles are not asked for. */
const MIN_ZOOM = 7;

export function addImagery(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let box: Box | null = null;
  let shown: Day | null = null;
  let opacity = 1;
  let search: AbortController | null = null;
  let stopDrawing: (() => void) | null = null;
  let count = 0;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const press = (label: string, click: () => void) => {
    const button = el('button', '', label);
    button.type = 'button';
    button.addEventListener('click', click);
    return button;
  };

  const panel = el('aside');
  panel.id = 'imagery-panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Recent imagery');
  const status = el('p', 'imagery-status');
  status.setAttribute('aria-live', 'polite');
  const draw = press('Draw area', () => (stopDrawing ? stopDrawing() : startDrawing()));
  const view = press('Use this view', () => {
    const { clientWidth: w, clientHeight: h } = map.getCanvas();
    // The middle of the screen, clear of the panels and the edge of the globe.
    const a = map.unproject([w * 0.3, h * 0.3]);
    const b = map.unproject([w * 0.7, h * 0.7]);
    pick([a.lng, a.lat], [b.lng, b.lat]);
  });
  const actions = el('div', 'imagery-actions');
  actions.append(draw, view);
  const list = el('ul', 'imagery-days');
  const slider = el('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '100';
  slider.value = '100';
  slider.addEventListener('input', () => {
    opacity = Number(slider.value) / 100;
    if (map.getLayer(ID)) map.setPaintProperty(ID, 'raster-opacity', opacity);
  });
  const fade = el('label', 'imagery-fade', 'Opacity');
  fade.append(slider);
  const save = el('a', 'imagery-save', 'Open full picture');
  save.target = '_blank';
  save.rel = 'noopener';
  const tools = el('div', 'imagery-tools');
  tools.append(fade, save);
  tools.hidden = true;
  // On a phone the panel covers the data layers, so it can be closed from itself.
  const close = press('×', () => toggle.click());
  close.className = 'imagery-close';
  close.setAttribute('aria-label', 'Close recent imagery');
  const header = el('header');
  header.append(el('h2', '', 'RECENT IMAGERY'), close);
  panel.append(header, actions, status, list, tools, el('p', 'imagery-credit', 'NASA GIBS · HLS 30 m'));
  document.body.append(panel);

  function report(state: SignalState): void {
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: ID, state, count } }));
  }

  /** The area outline and the picture: added now, and again if a new look wipes them. */
  function ensure(): void {
    try {
      if (!on || !box || !map.getStyle()) return;
      const { west, south, east, north } = box;
      // Under the place names. On Satellite there are none, so on top.
      const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
      if (shown && !map.getSource(ID)) {
        map.addSource(ID, {
          type: 'raster',
          tiles: tileUrls(shown.source, shown.day),
          tileSize: 256,
          minzoom: MIN_ZOOM,
          maxzoom: 12,
          bounds: [west, south, east, north],
        });
        map.addLayer({ id: ID, type: 'raster', source: ID, paint: { 'raster-opacity': opacity } }, map.getLayer(AREA) ? AREA : before);
      }
      if (!map.getSource(AREA)) {
        map.addSource(AREA, {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: [[west, south], [east, south], [east, north], [west, north], [west, south]] },
          },
        });
        map.addLayer({ id: AREA, type: 'line', source: AREA, paint: { 'line-color': '#4fd8f5', 'line-width': 1.5 } }, before);
      }
    } catch {
      /* the style is not ready; style.load tries again */
    }
  }

  function remove(ids: string[]): void {
    try {
      for (const id of ids) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
      }
    } catch {
      /* the map is already gone */
    }
  }

  function show(day: Day): void {
    shown = day;
    remove([ID]);
    ensure();
    for (const item of list.querySelectorAll('button')) {
      item.setAttribute('aria-pressed', String(item.dataset.key === `${day.day} ${day.source}`));
    }
    save.href = snapshotUrl(day.source, day.day, box!, 2048);
    tools.hidden = false;
    window.dispatchEvent(new CustomEvent('stop-spin'));
    const { west, south, east, north } = box!;
    const camera = map.cameraForBounds([west, south, east, north], { padding: 40 });
    // Close enough for the tiles to load, even for a wide area.
    map.easeTo({ center: camera?.center, zoom: Math.max(camera?.zoom ?? MIN_ZOOM, MIN_ZOOM + 0.1) });
  }

  function row(day: Day): HTMLLIElement {
    const button = press('', () => show(day));
    button.dataset.key = `${day.day} ${day.source}`;
    button.setAttribute('aria-pressed', 'false');
    const thumb = el('img');
    thumb.loading = 'lazy';
    thumb.alt = '';
    thumb.addEventListener('error', () => (thumb.style.visibility = 'hidden'));
    thumb.src = snapshotUrl(day.source, day.day, box!, 96);
    const words = el('span');
    words.append(
      el('b', '', day.day),
      el('small', '', `${SOURCES[day.source].name} · ${day.cloud === null ? 'cloud unknown' : `${day.cloud}% cloud`}`),
    );
    button.append(thumb, words);
    const item = el('li');
    item.append(button);
    return item;
  }

  async function find(): Promise<void> {
    search?.abort();
    const mine = (search = new AbortController());
    const area = box!;
    list.replaceChildren();
    tools.hidden = true;
    count = 0;
    status.textContent = 'Searching…';
    report('load');
    const signal = AbortSignal.any([mine.signal, AbortSignal.timeout(30_000)]);
    const query = async (days: number) => {
      const answers = await Promise.allSettled(
        (Object.keys(SOURCES) as Source[]).map(async source => {
          const res = await fetch(searchUrl(source, area, days, Date.now()), { signal });
          if (!res.ok) throw new Error(String(res.status));
          return parseScenes(await res.json(), source);
        }),
      );
      if (answers.every(a => a.status === 'rejected')) throw new Error('catalog unavailable');
      return groupDays(answers.flatMap(a => (a.status === 'fulfilled' ? a.value : [])));
    };
    try {
      let days = await query(RECENT_DAYS);
      if (!days.some(isClear)) days = await query(LOOKBACK_DAYS);
      if (mine !== search) return;
      count = days.length;
      list.replaceChildren(...days.map(row));
      status.textContent = days.length ? 'Pick a day. Cloud is for the whole scene.' : 'No pictures of this area in the last 90 days.';
      report('ok');
    } catch (e) {
      if (mine !== search) return;
      console.warn('[imagery]', e);
      status.textContent = 'NASA’s catalog did not answer. Pick the area again to retry.';
      report('fail');
    }
  }

  function pick(a: [number, number], b: [number, number]): void {
    const result = boxFrom(a, b);
    if ('error' in result) {
      status.textContent = result.error;
      return;
    }
    box = result.box;
    shown = null;
    remove([ID, AREA]);
    ensure();
    void find();
  }

  /** One drag over the map draws the area; the map holds still meanwhile. */
  function startDrawing(): void {
    const surface = map.getCanvasContainer();
    const rectangle = el('div', 'imagery-rectangle');
    let from: { x: number; y: number } | null = null;
    const pan = map.dragPan.isEnabled();
    const pinch = map.touchZoomRotate.isEnabled();
    map.dragPan.disable();
    map.touchZoomRotate.disable();
    surface.style.cursor = 'crosshair';
    surface.style.touchAction = 'none';
    draw.textContent = 'Cancel';
    status.textContent = 'Drag across the map to draw the area.';
    window.dispatchEvent(new CustomEvent('stop-spin'));

    const at = (e: PointerEvent) => {
      const r = surface.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      from = at(e);
      surface.setPointerCapture(e.pointerId);
      surface.append(rectangle);
    };
    const move = (e: PointerEvent) => {
      if (!from) return;
      const to = at(e);
      Object.assign(rectangle.style, {
        left: `${Math.min(from.x, to.x)}px`,
        top: `${Math.min(from.y, to.y)}px`,
        width: `${Math.abs(to.x - from.x)}px`,
        height: `${Math.abs(to.y - from.y)}px`,
      });
    };
    const up = (e: PointerEvent) => {
      if (!from) return;
      const to = at(e);
      const a = map.unproject([from.x, from.y]);
      const b = map.unproject([to.x, to.y]);
      stopDrawing?.();
      pick([a.lng, a.lat], [b.lng, b.lat]);
    };
    const cancel = () => stopDrawing?.();
    surface.addEventListener('pointerdown', down);
    surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerup', up);
    surface.addEventListener('pointercancel', cancel);

    stopDrawing = () => {
      stopDrawing = null;
      surface.removeEventListener('pointerdown', down);
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerup', up);
      surface.removeEventListener('pointercancel', cancel);
      rectangle.remove();
      if (pan) map.dragPan.enable();
      if (pinch) {
        map.touchZoomRotate.enable();
        map.touchZoomRotate.disableRotation();
      }
      surface.style.cursor = '';
      surface.style.touchAction = '';
      draw.textContent = 'Draw area';
      status.textContent = '';
    };
  }

  map.once('style.load', () => {
    ready = true;
  });
  map.on('style.load', () => {
    if (ready) ensure();
  });

  const toggle = press('Recent imagery', () => {
    on = !on;
    toggle.setAttribute('aria-pressed', String(on));
    panel.hidden = !on;
    if (on) {
      status.textContent = box ? '' : 'Draw an area, or zoom in and use this view.';
      if (box) {
        ensure();
        void find().then(() => on && shown && show(shown));
      } else report('ok');
    } else {
      stopDrawing?.();
      search?.abort();
      search = null;
      remove([ID, AREA]);
    }
  });
  toggle.id = ID;
  toggle.setAttribute('aria-pressed', 'false');
  document.body.append(toggle);
}
