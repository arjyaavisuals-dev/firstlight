// The Satellites layer: live satellites round the globe at their true heights (space.ts), or
// on the flat 2D map at the point directly below each, with a panel of class filters and the details of the one picked. After the
// satellite layer of God's Eye View (MIT License, see classes.ts).
//
// Element sets come from api/_satellites.ts; positions are worked out in worker.ts.
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import './satellites.css';
import { addGroup, CORE_GROUPS, readUcs, type Feed, type Satellite, type Ucs } from './catalog';
import { CLASSES, type ClassId } from './classes';
import { fetchFeed } from './feed';
import { createGround } from './ground';
import { addSatelliteSky } from './sky';
import { addOrbitView, type Ring } from './space';
import type { Orbit, ToWorker } from './worker';
import type { SignalState } from '../temperature-legend';

const ID = 'satellites';
const PICKED = 'satellites-picked';
/** The footprint outlines of the picked satellite (ground.ts). */
const GROUND = 'sat-ground';
/** How far from a dot, in px, a click still counts. */
const REACH = 8;
const ISS = 25544;
/** How far out the camera goes when Starlink comes on, so the whole shell is in view. */
const STARLINK_ZOOM = 0.5;
/** The system a satellite belongs to, by the group it came in. */
const SYSTEMS: Record<string, string> = { 'gps-ops': 'GPS', 'glo-ops': 'GLONASS', galileo: 'GALILEO', geo: 'GEO' };

/** The words of a satellite's tag: its name, then its class and system. */
function words(s: Satellite) {
  const system = s.noradId === ISS ? 'ISS' : SYSTEMS[s.groups[0]!];
  const name = s.noradId === ISS ? 'ISS' : s.name.trim().slice(0, 22);
  const label = CLASSES[s.classId].label.toUpperCase() + (system ? ` · ${system}` : '');
  return { name, label, station: s.classId === 'stations' };
}
/** Elements older than this are asked for again. */
const STALE_MS = 6 * 3_600_000;

export function addSatellites(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let worker: Worker | null = null;
  const catalog = new Map<number, Satellite>();
  /** In the order the worker was given them, so index i of a tick is list[i]. */
  let list: Satellite[] = [];
  let positions: Float32Array = new Float32Array(0);
  const shown = new Set<ClassId>(Object.keys(CLASSES) as ClassId[]);
  let picked: Satellite | null = null;
  let ucs: Ucs | null = null;
  let loadedAt = 0;
  let loading = false;
  let starlink: 'no' | 'loading' | 'yes' = 'no';
  let count = 0;
  /** Bumped by a reload, so answers for the old catalog are dropped. */
  let run = 0;
  const space = addOrbitView(map);
  /** The picked satellite's footprint and view below. */
  const ground = createGround(map);
  /** Orbit rings by list index, as the worker sends them. */
  const orbits = new Map<number, Float32Array>();
  let wasFlat = false;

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
  panel.id = 'sat-panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Satellites');
  const close = press('×', () => toggle.click());
  close.className = 'sat-close';
  close.setAttribute('aria-label', 'Close satellites');
  const header = el('header');
  header.append(el('h2', '', 'SATELLITES'), close);
  const status = el('p', 'sat-status');
  status.setAttribute('aria-live', 'polite');
  const filters = el('div', 'sat-filters');
  const chips = new Map<ClassId, HTMLElement>();
  for (const [id, { label, color }] of Object.entries(CLASSES) as [ClassId, { label: string; color: string }][]) {
    const chip = press('', () => setClass(id, !shown.has(id)));
    chip.dataset.class = id;
    chip.setAttribute('aria-pressed', String(shown.has(id)));
    const swatch = el('i');
    swatch.style.background = color;
    const number = el('b', '', '—');
    chip.append(swatch, el('span', '', label), number);
    chips.set(id, number);
    filters.append(chip);
  }
  const card = el('dl', 'sat-card');
  card.hidden = true;
  panel.append(header, status, filters, card, ground.box, el('p', 'sat-credit', 'CelesTrak · UCS · SeeSat-L · 3D: true height · 2D: the ground below'));
  document.body.append(panel);

  /** One Data layers row for each class, under the Satellites row. */
  const typeRows = new Map<ClassId, { row: HTMLElement; button: HTMLButtonElement; count: HTMLElement }>();
  for (const [id, { label, color }] of Object.entries(CLASSES) as [ClassId, { label: string; color: string }][]) {
    const row = el('div', 'data-toggle-row sat-type-row');
    const top = el('div', 'data-toggle-top');
    const left = el('div', 'data-toggle-left');
    const right = el('div', 'data-toggle-right');
    const swatch = el('span', 'data-icon sat-swatch');
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.color = color;
    const number = el('span', 'data-count data-count-empty', '—');
    const button = press('OFF', () => {
      if (on) {
        setClass(id, !shown.has(id));
        // The last type switched off takes the layer with it.
        if (!shown.size) toggle.click();
        return;
      }
      // From off, the layer comes on with this type alone.
      shown.clear();
      shown.add(id);
      only = true;
      toggle.click();
    });
    button.id = `${ID}-${id}`;
    left.append(swatch, el('span', 'data-name', label));
    right.append(number, button);
    top.append(left, right);
    row.append(top);
    typeRows.set(id, { row, button, count: number });
  }

  /** Brings the rows and the panel's chips up to date. */
  const write = (element: Element, text: string) => {
    if (element.textContent !== text) element.textContent = text;
  };

  function sync(): void {
    const totals = new Map<ClassId, number>();
    for (const s of list) totals.set(s.classId, (totals.get(s.classId) ?? 0) + 1);
    for (const [id, { button, count: number }] of typeRows) {
      const pressed = on && shown.has(id);
      const waiting = pressed && (id === 'starlink' ? starlink === 'loading' || loading : loading);
      const label = !pressed ? 'OFF' : waiting ? 'LOADING' : 'ON';
      // This runs with every answer from the worker: only what changed is written.
      const look = pressed ? `data-toggle-btn active ${waiting ? 'feed-loading' : 'feed-nominal'}` : 'data-toggle-btn';
      if (button.className !== look) button.className = look;
      write(button, label);
      button.setAttribute('aria-pressed', String(pressed));
      button.setAttribute('aria-label', `${CLASSES[id].label} satellites: ${label}`);
      const n = totals.get(id);
      write(number, !n ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
      number.classList.toggle('data-count-empty', !n);
      const chip = chips.get(id)!;
      write(chip, id === 'starlink' && starlink !== 'yes' ? '—' : String(n ?? 0));
      chip.parentElement!.setAttribute('aria-pressed', String(shown.has(id)));
    }
  }

  function zoomOut(): void {
    if (map.getZoom() <= STARLINK_ZOOM) return;
    // The turning would cancel the flight.
    window.dispatchEvent(new Event('stop-spin'));
    map.easeTo({ zoom: STARLINK_ZOOM, pitch: 0, duration: 1800 });
  }

  function setClass(id: ClassId, show: boolean): void {
    if (show) shown.add(id);
    else shown.delete(id);
    if (picked && !shown.has(picked.classId)) picked = null;
    if (on && show && id === 'starlink') {
      zoomOut();
      void loadStarlink();
    }
    draw();
    sync();
  }

  function report(state: SignalState): void {
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: ID, state, count } }));
  }

  const send = (message: ToWorker) => worker?.postMessage(message);

  const where = (i: number): [number, number] | null =>
    Number.isFinite(positions[i * 4]) ? [positions[i * 4], positions[i * 4 + 1]] : null;

  function points(only?: Satellite) {
    const features: unknown[] = [];
    list.forEach((s, i) => {
      if (only ? s !== only : !shown.has(s.classId)) return;
      const at = where(i);
      // The name and height are for the sky of the 3D view (sky.ts).
      if (at) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties: { n: s.noradId, c: CLASSES[s.classId].color, name: s.name, km: positions[i * 4 + 2] } });
    });
    return { type: 'FeatureCollection' as const, features };
  }

  /** The globe: every shown satellite in space, and the rings of the station and the one picked. */
  function orbitDraw(): void {
    const dots = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      const at = shown.has(s.classId) && where(i);
      if (at) dots.push({ id: s.noradId, color: CLASSES[s.classId].color, lng: at[0], lat: at[1], km: positions[i * 4 + 2]!, words: s.classId === 'starlink' ? undefined : words(s) });
    }
    const rings: Ring[] = [];
    list.forEach((s, i) => {
      if (s !== picked && !(s.noradId === ISS && shown.has(s.classId))) return;
      const points = orbits.get(i);
      if (points) rings.push({ color: CLASSES[s.classId].color, points });
      else send({ type: 'orbit', index: i });
    });
    space.set(dots, rings, picked?.noradId ?? 0);
  }

  /** The sources and layers: added now, and again if a new look wipes them. */
  function ensure(): void {
    try {
      if (!on || !map.getStyle() || map.getSource(ID)) return;
      map.addSource(ID, { type: 'geojson', data: points() as never });
      map.addSource(PICKED, { type: 'geojson', data: points(picked ?? undefined) as never });
      map.addLayer({
        id: ID, type: 'circle', source: ID,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 1.8, 6, 4],
          'circle-color': ['get', 'c'], 'circle-stroke-color': '#02020a', 'circle-stroke-width': 0.5,
        },
      });
      map.addLayer({
        id: PICKED, type: 'circle', source: PICKED,
        paint: { 'circle-radius': 9, 'circle-opacity': 0, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
      });
    } catch {
      /* the style is not ready; style.load tries again */
    }
  }

  function remove(): void {
    ground.set(null);
    try {
      // The footprint goes too: emptying its source alone could leave the outlines drawn.
      for (const id of [GROUND, PICKED, ID]) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
      }
    } catch {
      /* the map is already gone */
    }
  }

  function describe(): void {
    card.hidden = !picked;
    if (!picked) return;
    const i = list.indexOf(picked);
    const at = where(i);
    const rows: [string, string][] = [
      ['Class', CLASSES[picked.classId].label],
      ['NORAD', String(picked.noradId)],
      ['COSPAR', picked.cosparId],
      ['Owner', picked.owner],
      ['Operator', picked.operator],
      ['Purpose', picked.purpose],
      ['Height', at ? `${Math.round(positions[i * 4 + 2]).toLocaleString('en-US')} km` : ''],
      ['Speed', at ? `${positions[i * 4 + 3].toFixed(2)} km/s` : ''],
      ['Below', at ? `${at[1].toFixed(2)}°, ${at[0].toFixed(2)}°` : ''],
      ['Inclination', `${picked.inclination.toFixed(1)}°`],
      ['Orbit', `${Math.round(picked.period)} min`],
    ];
    card.replaceChildren(el('dt', 'sat-name', picked.name));
    for (const [term, value] of rows) if (value) card.append(el('dt', '', term), el('dd', '', value));
  }

  /** Brings the footprint and view below to where the picked satellite is now. */
  function showGround(): void {
    const i = picked ? list.indexOf(picked) : -1;
    const at = i < 0 ? null : where(i);
    ground.set(picked && at ? { id: picked.noradId, lng: at[0], lat: at[1], km: positions[i * 4 + 2]! } : null);
  }

  /** Sources already emptied. Emptying one again every tick would keep the map reloading it. */
  const emptied = new WeakSet<GeoJSONSource>();
  function put(id: string, data: { type: 'FeatureCollection'; features: unknown[] }): void {
    const source = map.getSource(id) as GeoJSONSource | undefined;
    if (!source) return;
    const empty = !data.features.length;
    if (empty && emptied.has(source)) return;
    if (empty) emptied.add(source);
    else emptied.delete(source);
    source.setData(data as never);
  }

  function draw(): void {
    if (!on) return;
    ensure();
    // The ground dots are for the flat map and the close-up views; the globe has its own.
    wasFlat = space.flat();
    const none = { type: 'FeatureCollection' as const, features: [] };
    const data = wasFlat ? points() : none;
    count = list.reduce((n, s, i) => n + Number(shown.has(s.classId) && !!where(i)), 0);
    put(ID, data);
    put(PICKED, wasFlat && picked ? points(picked) : none);
    if (wasFlat) space.clear();
    else orbitDraw();
    sync();
    describe();
    showGround();
    if (positions.length) report('ok');
  }

  async function fetchGroup(group: string): Promise<Feed> {
    return fetchFeed(group);
  }

  function take(group: string, feed: Feed): void {
    const added = addGroup(catalog, group, feed, ucs!);
    list = list.concat(added);
    send({ type: 'add', elements: added.map(s => s.elements) });
  }

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    const mine = ++run;
    catalog.clear();
    list = [];
    positions = new Float32Array(0);
    picked = null;
    orbits.clear();
    starlink = 'no';
    send({ type: 'reset' });
    status.textContent = 'Loading orbits…';
    report('load');
    sync();
    let failed = 0;
    try {
      // Operators and purposes are extra: the layer works without them.
      ucs ??= await fetch('/data/ucs-satellites.json')
        .then(async res => readUcs(await res.json()))
        .catch(() => null);
      ucs ??= new Map();
      // A few at a time, taken in order, so the first group to name an object keeps it.
      const answers = CORE_GROUPS.map(() => null as Promise<Feed | null> | null);
      const ask = (i: number) => (answers[i] ??= fetchGroup(CORE_GROUPS[i]).catch(e => (console.warn('[satellites]', e), null)));
      for (let i = 0; i < CORE_GROUPS.length; i++) {
        for (let next = i; next < Math.min(i + 3, CORE_GROUPS.length); next++) void ask(next);
        const feed = await ask(i);
        if (mine !== run) return;
        if (feed) take(CORE_GROUPS[i], feed);
        else failed++;
      }
    } finally {
      loading = false;
      sync();
    }
    if (!list.length) {
      status.textContent = 'Orbit data is unavailable. Turn the layer off and on to retry.';
      report('fail');
      return;
    }
    // With feeds missing, switching the layer off and on asks for them again.
    loadedAt = failed ? 0 : Date.now();
    status.textContent = failed ? `${failed} of ${CORE_GROUPS.length} feeds did not answer.` : 'Click a dot for details.';
    if (shown.has('starlink')) void loadStarlink();
  }

  async function loadStarlink(): Promise<void> {
    if (starlink !== 'no' || loading) return;
    starlink = 'loading';
    const mine = run;
    status.textContent = 'Loading Starlink…';
    sync();
    try {
      const feed = await fetchGroup('starlink');
      if (mine !== run) return;
      take('starlink', feed);
      starlink = 'yes';
      status.textContent = 'Click a dot for details.';
    } catch (e) {
      console.warn('[satellites]', e);
      if (mine !== run) return;
      starlink = 'no';
      status.textContent = 'Starlink did not load. Switch it off and on to retry.';
      sync();
    }
  }

  function start(): void {
    if (!worker) {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<Float32Array | Orbit>) => {
        if (data instanceof Float32Array) positions = data;
        else orbits.set(data.index, data.points);
        // In a hidden tab nothing needs drawing; the next answer after it is seen draws.
        if (!document.hidden) draw();
      };
      worker.onerror = e => {
        console.warn('[satellites] worker', e.message);
        status.textContent = 'Orbits could not be worked out in this browser.';
        report('fail');
      };
    }
    ensure();
    send({ type: 'run' });
    if (Date.now() - loadedAt > STALE_MS) void load();
    else {
      report('ok');
      if (shown.has('starlink')) void loadStarlink();
    }
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready) ensure();
  });
  map.on('click', e => {
    if (!on) return;
    let id: number | null = null;
    if (!space.flat()) id = space.pick(e.point.x, e.point.y, REACH);
    else if (map.getLayer(ID)) {
      const [feature] = map.queryRenderedFeatures(
        [[e.point.x - REACH, e.point.y - REACH], [e.point.x + REACH, e.point.y + REACH]],
        { layers: [ID] },
      );
      id = feature ? Number(feature.properties?.n) : null;
    }
    picked = id === null ? null : (catalog.get(id) ?? null);
    // Worked out afresh: an old ring drifts off its satellite.
    orbits.clear();
    draw();
  });
  // Between the globe and the flat map, change over at once, not at the next tick.
  map.on('render', () => {
    if (on && space.flat() !== wasFlat) draw();
  });

  /** Set by a type's row, so the layer comes on with that type alone. */
  let only = false;
  const toggle = press('Satellites', () => {
    on = !on;
    // The Satellites switch itself means every type.
    if (on && !only) for (const id of typeRows.keys()) shown.add(id);
    only = false;
    toggle.setAttribute('aria-pressed', String(on));
    panel.hidden = !on;
    if (on && shown.has('starlink')) zoomOut();
    sync();
    if (!ready) return;
    if (on) start();
    else {
      send({ type: 'stop' });
      picked = null;
      card.hidden = true;
      space.clear();
      remove();
    }
  });
  toggle.id = ID;
  toggle.setAttribute('aria-pressed', 'false');
  document.body.append(toggle);
  // addHud() queued the Satellites row first, so it is there by now.
  queueMicrotask(() => {
    document.querySelector('[data-layer-id="satellites"]')?.after(...[...typeRows.values()].map(t => t.row));
    sync();
  });

  // The same satellites in the sky of the 3D view.
  addSatelliteSky(map);
}
