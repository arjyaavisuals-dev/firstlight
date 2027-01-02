// The Spain panel, on the right: Renfe's trains and DGT's road incidents (api/_spain-live.ts).
// It and its map layers are there only while the map is on Spain and zoomed in to the country;
// nothing is fetched otherwise. A short stack of cards, each opening to show its breakdown.
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import './spain.css';
import type { Incident, Train } from '../api/_spain-live';
import { drawIcon, ICON_RATIO, type IconName } from './spain-icons';
import { addSpainFuel } from './spain-fuel';
import { trainCar, trainMotion } from './spain-rails';
import { madridTraffic } from './traffic/madrid';

const MIN_ZOOM = 4.5;
const TRAIN_POLL_MS = 30_000;
const ROAD_POLL_MS = 3 * 60_000;
const FRAME_MS = 100;
/** From this zoom a train is drawn as a car lying along the track, not as a badge. */
const CAR_ZOOM = 13;

/** Rough outline of mainland Spain, [lng, lat]. */
const MAINLAND: [number, number][] = [
  [-9.3, 43], [-7.9, 43.8], [-1.8, 43.4], [-0.7, 42.9], [0.7, 42.8], [3.3, 42.4], [3.2, 41.8], [0.8, 40.8], [-0.3, 39.4],
  [0.2, 38.7], [-0.7, 37.6], [-2.2, 36.7], [-5.4, 36], [-7.4, 37.2], [-7, 38.2], [-7.5, 39.6], [-6.9, 40], [-6.8, 41],
  [-6.2, 41.6], [-6.6, 41.9], [-8.9, 41.9],
];

export function inSpain(lng: number, lat: number): boolean {
  // The Balearics and the Canaries.
  if ((lng > 1.1 && lng < 4.4 && lat > 38.6 && lat < 40.1) || (lng > -18.2 && lng < -13.3 && lat > 27.6 && lat < 29.5)) return true;
  let inside = false;
  MAINLAND.forEach(([x, y], i) => {
    const [px, py] = MAINLAND[(i || MAINLAND.length) - 1];
    if (y > lat !== py > lat && lng < ((px - x) * (lat - y)) / (py - y) + x) inside = !inside;
  });
  return inside;
}

const TRAIN_KINDS = { commuter: ['Cercanías', '#4fd8f5'], long: ['Long distance', '#c58bff'] } as const;
const ROAD_KINDS: Record<string, [string, string]> = {
  accident: ['Accidents', '#ff4d4d'],
  closure: ['Closures', '#ff2d95'],
  traffic: ['Slow traffic', '#ff9f1c'],
  weather: ['Weather and rockfall', '#62b5ff'],
  hazard: ['Hazards', '#ffe14d'],
  roadworks: ['Roadworks', '#c9a66b'],
};
/** Every map icon and its badge colour. */
const ICONS = Object.entries({ ...TRAIN_KINDS, ...ROAD_KINDS }).map(([kind, [, colour]]) => [kind as IconName, colour] as const);
const iconId = (kind: string) => `spain-icon-${kind}`;
const carId = (kind: string) => `spain-car-${kind}`;
/** Where incidents overlap, the higher rank is drawn on top. */
const RANK: Record<string, number> = { accident: 2, closure: 1 };

type Key = 'trains' | 'roads';
type Feed<T> = { on: boolean; items: T[]; at: number; asked: number; loading: boolean; failed: boolean };
const empty = <T>(): Feed<T> => ({ on: true, items: [], at: 0, asked: 0, loading: false, failed: false });

type Kid = Node | string | false | null;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const kid of kids) if (kid) node.append(kid);
  return node;
}

export function addSpain(map: MapLibreMap): void {
  addSpainFuel(map, inSpain);
  const feeds: { trains: Feed<Train>; roads: Feed<Incident> } = { trains: empty<Train>(), roads: empty<Incident>() };
  const motion = trainMotion(map);
  /** The cards whose breakdown is showing. */
  const open = new Set<Key | 'traffic'>();
  let shown = false;
  let collapsed = window.matchMedia('(max-width: 767px)').matches;
  let popup: maplibregl.Popup | null = null;

  // Madrid's moving traffic. It redraws its card when what the card says changes.
  const traffic = madridTraffic(map, () => {
    if (shown) render();
  });

  const collapse = h('button', 'panel-collapse-btn');
  collapse.type = 'button';
  const body = h('div', 'spain-panel-body');
  const root = h('aside', '', h('div', 'panel-header', h('span', 'panel-title', 'Spain'), collapse), body);
  root.id = 'spain-panel';
  root.hidden = true;
  document.body.append(root);

  function card(key: Key, title: string, unit: string, detail: Node[]): HTMLElement {
    const feed = feeds[key];
    const expanded = open.has(key);

    const disclose = h('button', 'rail-card-disclosure', h('span', 'rail-card-title', title));
    disclose.type = 'button';
    disclose.dataset.focus = `${key}-open`;
    disclose.setAttribute('aria-expanded', String(expanded));
    disclose.addEventListener('click', () => {
      if (!open.delete(key)) open.add(key);
      render();
    });

    const toggle = h('button', `panel-layer-toggle${feed.on ? ' active' : ''}`, !feed.on ? 'OFF' : feed.failed && !feed.at ? 'ERROR' : !feed.at ? 'LOADING' : 'ON');
    toggle.type = 'button';
    toggle.dataset.focus = `${key}-toggle`;
    toggle.setAttribute('aria-pressed', String(feed.on));
    toggle.setAttribute('aria-label', `${title} on map: ${toggle.textContent}`);
    toggle.addEventListener('click', () => {
      feed.on = !feed.on;
      popup?.remove();
      tick();
      draw();
    });

    const summary = !feed.on
      ? 'Hidden from map'
      : feed.failed
        ? `Feed unavailable${feed.at ? ', showing the last answer' : ''}`
        : feed.at
          ? `${feed.items.length.toLocaleString('en-US')} ${unit} · ${new Date(feed.at).toISOString().slice(11, 16)} UTC`
          : 'Loading…';

    return h(
      'section',
      `rail-card${expanded ? ' is-open' : ''}`,
      h('div', 'rail-card-header', h('div', 'rail-card-heading', disclose), toggle, h('div', 'rail-card-compact', summary)),
      expanded && h('div', 'rail-card-body', ...detail),
    );
  }

  function trafficCard(): HTMLElement {
    const expanded = open.has('traffic');
    const disclose = h('button', 'rail-card-disclosure', h('span', 'rail-card-title', 'Madrid traffic'));
    disclose.type = 'button';
    disclose.dataset.focus = 'traffic-open';
    disclose.setAttribute('aria-expanded', String(expanded));
    disclose.addEventListener('click', () => {
      if (!open.delete('traffic')) open.add('traffic');
      render();
    });
    const toggle = h('button', `panel-layer-toggle${traffic.on ? ' active' : ''}`, traffic.on ? 'ON' : 'OFF');
    toggle.type = 'button';
    toggle.dataset.focus = 'traffic-toggle';
    toggle.setAttribute('aria-pressed', String(traffic.on));
    toggle.setAttribute('aria-label', `Madrid traffic on map: ${toggle.textContent}`);
    toggle.addEventListener('click', () => traffic.toggle());
    return h(
      'section',
      `rail-card${expanded ? ' is-open' : ''}`,
      h('div', 'rail-card-header', h('div', 'rail-card-heading', disclose), toggle, h('div', 'rail-card-compact', traffic.summary())),
      expanded && h('div', 'rail-card-body', h('div', 'rail-card-line', 'Green is free flow, amber slow, red jammed, white has no counter. The dots are simulated from the city’s roadside counters; they are not real vehicles. Source: Ayuntamiento de Madrid')),
    );
  }

  function legend(kind: IconName, colour: string, label: string, count: number): HTMLElement {
    const icon = drawIcon(kind, colour);
    icon.setAttribute('aria-hidden', 'true');
    return h('div', `rail-card-legend-entry${count ? '' : ' is-zero'}`, icon, h('span', '', label), h('b', '', count.toLocaleString('en-US')));
  }

  function render(): void {
    collapse.textContent = collapsed ? 'Show' : 'Hide';
    collapse.setAttribute('aria-expanded', String(!collapsed));
    collapse.setAttribute('aria-label', `${collapsed ? 'Show' : 'Hide'} Spain panel`);
    root.dataset.collapsed = String(collapsed);
    if (collapsed) return;
    const { trains, roads } = feeds;
    // A redraw replaces the cards, so keep the reading position and the focused button.
    const scrolled = body.scrollTop;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.focus;
    body.replaceChildren(
      trafficCard(),
      card('trains', 'Trains', 'trains', [
        ...Object.entries(TRAIN_KINDS).map(([kind, [label, colour]]) => legend(kind as IconName, colour, label, trains.items.filter(t => t.kind === kind).length)),
        h('div', 'rail-card-line', 'Movement between reports is estimated along the railway lines. Source: Renfe (CC BY 4.0)'),
      ]),
      card('roads', 'Road incidents', 'incidents', [
        ...Object.entries(ROAD_KINDS).map(([kind, [label, colour]]) => legend(kind as IconName, colour, label, roads.items.filter(i => i.kind === kind).length)),
        h('div', 'rail-card-line', 'Tap a map icon for details. Catalonia and the Basque Country are not covered. Source: DGT'),
      ]),
    );
    // Runs after the petrol card has been put back.
    queueMicrotask(() => {
      body.scrollTop = scrolled;
      if (focused) body.querySelector<HTMLElement>(`[data-focus="${focused}"]`)?.focus({ preventScroll: true });
    });
  }

  const point = (lng: number, lat: number, properties: Record<string, unknown>) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [lng, lat] }, properties });
  const collection = (features: ReturnType<typeof point>[]) => ({ type: 'FeatureCollection' as const, features });

  const trainData = () => collection(motion.all().map(p => point(p.at[0], p.at[1], { id: p.train.id, icon: iconId(p.train.kind), car: carId(p.train.kind), bearing: p.bearing, rank: 0 })));

  const roadData = () => collection(feeds.roads.items.map(i => point(i.lng, i.lat, { id: i.id, icon: iconId(ROAD_KINDS[i.kind] ? i.kind : 'hazard'), rank: RANK[i.kind] ?? 0 })));

  /** A new style drops added images, so this is checked each time a layer is drawn. */
  function addIcons(): void {
    for (const [kind, colour] of ICONS) {
      if (map.hasImage(iconId(kind))) continue;
      const canvas = drawIcon(kind, colour);
      map.addImage(iconId(kind), canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: ICON_RATIO });
    }
    for (const [kind, [, colour]] of Object.entries(TRAIN_KINDS)) if (!map.hasImage(carId(kind))) map.addImage(carId(kind), trainCar(colour), { pixelRatio: 3 });
  }

  /** Puts a layer on the map, or takes it off, to match the panel. */
  function layer(key: Key, on: boolean): void {
    const id = `spain-${key}`;
    const source = map.getSource<GeoJSONSource>(id);
    if (key === 'trains') motion.sync(on);
    if (!on) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (source) map.removeSource(id);
      return;
    }
    addIcons();
    const data = key === 'trains' ? trainData() : roadData();
    if (source) source.setData(data);
    else map.addSource(id, { type: 'geojson', data });
    if (map.getLayer(id)) return;
    if (key === 'roads') {
      map.addLayer({
        id,
        type: 'symbol',
        source: id,
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 9, 0.8, 12, 1],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'symbol-sort-key': ['get', 'rank'],
        },
      });
      return;
    }
    // Under the 3D buildings, so that they hide a train behind them.
    const buildings = map.getStyle().layers.find(l => l.type === 'fill-extrusion')?.id;
    map.addLayer(
      {
        id,
        type: 'symbol',
        source: id,
        layout: {
          'icon-image': ['step', ['zoom'], ['get', 'icon'], CAR_ZOOM, ['get', 'car']],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 9, 0.8, 12.9, 1, 13, 0.45, 17, 1.1],
          'icon-rotate': ['step', ['zoom'], 0, CAR_ZOOM, ['get', 'bearing']],
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      },
      buildings,
    );
  }

  function draw(): void {
    try {
      layer('roads', shown && feeds.roads.on);
      layer('trains', shown && feeds.trains.on);
    } catch {
      // The style is between looks: 'style.load' draws again.
    }
    render();
  }

  async function load<T>(key: Key, feed: Feed<T>, every: number): Promise<void> {
    if (!feed.on || feed.loading || Date.now() - feed.asked < every - 1000) return;
    feed.loading = true;
    feed.asked = Date.now();
    try {
      const res = await fetch(`/api/spain-${key}`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      const answer = (await res.json()) as { at: number; items: T[] };
      if (!Array.isArray(answer.items)) throw new Error('not a list');
      feed.items = answer.items;
      feed.at = answer.at;
      feed.failed = false;
      if (key === 'trains') motion.update(answer.items as Train[]);
    } catch (e) {
      console.warn('[spain]', key, e);
      feed.failed = true;
    }
    feed.loading = false;
    draw();
  }

  function tick(): void {
    if (!shown || document.hidden) return;
    void load('trains', feeds.trains, TRAIN_POLL_MS);
    void load('roads', feeds.roads, ROAD_POLL_MS);
  }

  function update(): void {
    const { lng, lat } = map.getCenter().wrap();
    const next = map.getZoom() >= MIN_ZOOM && inSpain(lng, lat);
    if (next === shown) return;
    shown = next;
    root.hidden = !shown;
    traffic.setSpain(shown);
    if (!shown) {
      popup?.remove();
      // Coming back, trains start where they are reported, not where they were left.
      motion.clear();
      feeds.trains.asked = 0;
      feeds.trains.at = 0;
      feeds.trains.items = [];
    }
    draw();
    tick();
  }

  collapse.addEventListener('click', () => {
    collapsed = !collapsed;
    render();
  });
  map.on('moveend', update);
  map.on('style.load', () => {
    if (shown) draw();
  });
  window.setInterval(tick, 5000);
  window.setInterval(() => {
    if (!shown || !feeds.trains.on || document.hidden) return;
    map.getSource<GeoJSONSource>('spain-trains')?.setData(trainData());
  }, FRAME_MS);

  map.on('click', event => {
    if (!shown) return;
    const layers = ['spain-trains', 'spain-roads'].filter(id => map.getLayer(id));
    if (!layers.length) return;
    const { x, y } = event.point;
    const hit = map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers })[0];
    if (!hit) return;
    const id = hit.properties?.id;
    let lines: string[];
    let at: [number, number];
    if (hit.layer.id === 'spain-trains') {
      const placed = motion.get(id);
      if (!placed) return;
      at = placed.at;
      lines = [placed.train.name, TRAIN_KINDS[placed.train.kind][0], placed.train.stopped ? 'At a station' : 'Running'];
    } else {
      const i = feeds.roads.items.find(item => item.id === id);
      if (!i) return;
      at = [i.lng, i.lat];
      lines = [[i.road, i.km && `km ${i.km}`].filter(Boolean).join(' ') || 'Road incident', ROAD_KINDS[i.kind]?.[0] ?? i.kind, i.detail, i.place, i.since && `Since ${i.since.slice(0, 10)}`];
    }
    popup?.remove();
    const content = h('div', '', ...lines.filter(Boolean).map((line, n) => h(n ? 'div' : 'strong', '', line)));
    popup = new maplibregl.Popup({ className: 'spain-popup', closeButton: false }).setLngLat(at).setDOMContent(content).addTo(map);
  });
}
