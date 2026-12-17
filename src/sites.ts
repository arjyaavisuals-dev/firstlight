// The defense-site layers: Military bases (the Department of Defense's MIRTA,
// through the USDOT National Transportation Atlas Database) and Former defense
// sites (the Army Corps of Engineers' FUDS inventory). Each draws from a GeoJSON
// feed that api/bases.ts or api/fuds.ts builds from a public ArcGIS service.
//
// Both are ordinary MapLibre layers over the globe, put back after a look change.
// A click on a site opens a small card with what the feed knows about it.
import { Popup, type GeoJSONSourceSpecification, type LayerSpecification, type Map as MapLibreMap } from 'maplibre-gl';
import './sites.css';
import { pointsOf, type SiteCollection } from './sites-geo';
import type { SignalState } from './temperature-legend';

type Key = 'bases' | 'fuds';
type Props = Record<string, unknown>;

type Site = {
  key: Key;
  label: string;
  endpoint: string;
  attribution: string;
  /** Ids of the GeoJSON sources that `sources` returns. */
  sourceIds: string[];
  /** The sources to add, built once from what the feed sent. */
  sources(data: SiteCollection): Record<string, SiteCollection>;
  layers: LayerSpecification[];
  /** What a click shows: a name and a few plain lines. */
  describe(props: Props): { title: string; lines: string[] };
};

/** How far from a dot, in px, a click or a hover still counts. */
const REACH = 6;
/** After a failed load, how long to wait before asking again. */
const RETRY_MS = 30_000;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const BASES: Site = {
  key: 'bases',
  label: 'Military bases',
  endpoint: '/api/bases',
  attribution:
    'Bases: <a href="https://doi.org/10.21949/1522149" target="_blank" rel="noopener">DoD MIRTA via USDOT BTS</a>',
  sourceIds: ['bases', 'bases-pts'],
  // The outlines show close up; a dot per base shows from far away.
  sources: data => ({ bases: data, 'bases-pts': pointsOf(data) }),
  layers: [
    {
      id: 'bases-fill',
      type: 'fill',
      source: 'bases',
      minzoom: 3,
      paint: {
        'fill-color': '#ff7a45',
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.35, 9, 0.22],
      },
    },
    {
      id: 'bases-line',
      type: 'line',
      source: 'bases',
      minzoom: 3,
      paint: {
        'line-color': '#ffa37a',
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 10, 1.4],
        'line-opacity': 0.9,
      },
    },
    {
      id: 'bases-halo',
      type: 'circle',
      source: 'bases-pts',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 5, 6, 11],
        'circle-color': '#ff7a45',
        'circle-blur': 0.8,
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.22, 8, 0.12, 10, 0],
      },
    },
    {
      id: 'bases-dot',
      type: 'circle',
      source: 'bases-pts',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 1.6, 6, 3.4, 9, 4],
        'circle-color': '#ff8a50',
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 0.6,
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 8, 1, 11, 0],
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.75, 11, 0],
      },
    },
  ],
  describe(p) {
    return {
      title: text(p.n) || 'Military site',
      lines: [text(p.c), text(p.s), p.j ? 'Joint base' : ''].filter(Boolean),
    };
  },
};

const FUDS_STATUS: Record<number, string> = {
  0: 'No projects',
  1: 'Has projects',
  2: 'All projects at site closeout',
};

const FUDS: Site = {
  key: 'fuds',
  label: 'Former defense sites',
  endpoint: '/api/fuds',
  attribution: 'Defense sites: US Army Corps of Engineers FUDS',
  sourceIds: ['fuds'],
  sources: data => ({ fuds: data }),
  layers: [
    {
      id: 'fuds-dot',
      type: 'circle',
      source: 'fuds',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 1.2, 5, 2.6, 9, 4.5, 13, 7],
        'circle-color': '#c79bff',
        // Sites with projects stand out; the rest recede.
        'circle-opacity': ['case', ['==', ['get', 't'], 1], 0.95, 0.55],
        'circle-stroke-color': '#28104a',
        'circle-stroke-width': 0.6,
      },
    },
  ],
  describe(p) {
    const place = [text(p.c), text(p.s).toUpperCase()].filter(Boolean).join(', ');
    const district = text(p.d).toUpperCase();
    return {
      title: text(p.n) || 'Former defense site',
      lines: [place, district ? `USACE ${district} district` : '', FUDS_STATUS[Number(p.t)] ?? ''].filter(Boolean),
    };
  },
};

/** One card for both layers, so two never stack. */
let card: Popup | null = null;
const sharedCard = () =>
  (card ??= new Popup({ closeButton: false, closeOnMove: false, className: 'site-popup', maxWidth: '240px', offset: 10 }));

function addSiteLayer(map: MapLibreMap, cfg: Site): void {
  const layerIds = cfg.layers.map(layer => layer.id);
  let on = false;
  let ready = false;
  let built: Record<string, SiteCollection> | null = null;
  let count = 0;
  let loading = false;
  let retryTimer = 0;
  let hovering = false;

  function report(state: SignalState): void {
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: cfg.key, state, count } }));
  }

  /** The sources and layers: added now, and again if a new look wipes them. */
  function ensure(): void {
    try {
      if (!on || !built || !map.getStyle()) return;
      cfg.sourceIds.forEach((id, i) => {
        if (map.getSource(id)) return;
        map.addSource(id, {
          type: 'geojson',
          data: built![id],
          attribution: i === 0 ? cfg.attribution : undefined,
        } as unknown as GeoJSONSourceSpecification);
      });
      // Under the place names. On Satellite there are none, so on top.
      const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
      for (const layer of cfg.layers) if (!map.getLayer(layer.id)) map.addLayer(layer, before);
    } catch {
      /* the style is not ready; style.load tries again */
    }
  }

  function remove(): void {
    try {
      for (const id of layerIds) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of cfg.sourceIds) if (map.getSource(id)) map.removeSource(id);
    } catch {
      /* the map is already gone */
    }
  }

  async function load(): Promise<void> {
    if (built) {
      ensure();
      report('ok');
      return;
    }
    if (loading) return;
    loading = true;
    try {
      const res = await fetch(cfg.endpoint, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as SiteCollection;
      if (!Array.isArray(body.features) || !body.features.length) throw new Error('no sites');
      built = cfg.sources(body);
      count = body.features.length;
      if (on) {
        ensure();
        report('ok');
      }
    } catch (e) {
      console.warn(`[${cfg.key}]`, e);
      if (on) {
        report('fail');
        retryTimer = window.setTimeout(() => void load(), RETRY_MS);
      }
    } finally {
      loading = false;
    }
  }

  function start(): void {
    if (!built) report('load');
    void load();
  }

  function stop(): void {
    window.clearTimeout(retryTimer);
    if (card?.isOpen()) card.remove();
    if (hovering) map.getCanvas().style.cursor = '';
    hovering = false;
    remove();
  }

  /** The site under a point, if any. */
  function pick(point: { x: number; y: number }) {
    const layers = layerIds.filter(id => map.getLayer(id));
    if (!layers.length) return undefined;
    return map.queryRenderedFeatures(
      [
        [point.x - REACH, point.y - REACH],
        [point.x + REACH, point.y + REACH],
      ] as [[number, number], [number, number]],
      { layers },
    )[0];
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready && on) ensure();
  });

  map.on('mousemove', e => {
    if (!on) return;
    if (pick(e.point)) {
      map.getCanvas().style.cursor = 'pointer';
      hovering = true;
    } else if (hovering) {
      map.getCanvas().style.cursor = '';
      hovering = false;
    }
  });

  map.on('click', e => {
    if (!on) return;
    const feature = pick(e.point);
    if (!feature) return;
    const { title, lines } = cfg.describe((feature.properties ?? {}) as Props);
    // Built from text nodes: nothing from the feed is ever read as markup.
    const el = document.createElement('div');
    const head = document.createElement('b');
    head.textContent = title;
    el.append(head);
    for (const line of lines) {
      const row = document.createElement('span');
      row.textContent = line;
      el.append(row);
    }
    const at: [number, number] =
      feature.geometry.type === 'Point'
        ? (feature.geometry.coordinates as [number, number])
        : [e.lngLat.lng, e.lngLat.lat];
    sharedCard().setLngLat(at).setDOMContent(el).addTo(map);
  });

  const button = document.createElement('button');
  button.id = cfg.key;
  button.type = 'button';
  button.textContent = cfg.label;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    if (!ready) return;
    if (on) start();
    else stop();
  });
  document.body.append(button);
}

export const addBases = (map: MapLibreMap): void => addSiteLayer(map, BASES);
export const addFuds = (map: MapLibreMap): void => addSiteLayer(map, FUDS);
