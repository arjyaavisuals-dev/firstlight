// Spain's petrol stations with today's prices, from the ministry's keyless REST service.
// Its switch is a card in the Spain panel. Nothing is downloaded until it is switched on.
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';

const URL_ALL = 'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/';
const ID = 'spain-fuel';
const MIN_ZOOM = 4.5;
const REFRESH_MS = 30 * 60_000;

type Row = Record<string, string>;

/** The service writes numbers with a decimal comma. */
const num = (s: string | undefined) => (s ? Number(s.replace(',', '.')) : NaN);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...kids);
  return node;
}

export function addSpainFuel(map: MapLibreMap, inSpain: (lng: number, lat: number) => boolean): void {
  let on = false;
  let shown = false;
  let loading = false;
  let failed = false;
  let at = 0;
  let date = '';
  let rows: Row[] = [];
  let cuts = [0, 0];
  let popup: maplibregl.Popup | null = null;

  const toggle = el('button', 'panel-layer-toggle');
  toggle.type = 'button';
  const note = el('div', 'rail-card-line');
  note.style.whiteSpace = 'pre-line';
  const icon = el('span', 'data-icon', '⛽');
  icon.setAttribute('aria-hidden', 'true');
  const card = el(
    'section',
    'rail-card',
    el('div', 'rail-card-header', el('div', 'rail-card-heading', icon, el('span', 'rail-card-title', 'Petrol stations')), toggle),
    el('div', 'rail-card-body', note),
  );

  // The Spain panel is built right after this call, and it empties its body on every redraw:
  // put the card back at the end each time.
  queueMicrotask(() => {
    const body = document.querySelector('#spain-panel .spain-panel-body');
    if (!body) return;
    const keep = () => {
      if (card.parentNode !== body) body.append(card);
    };
    new MutationObserver(keep).observe(body, { childList: true });
    keep();
  });

  function label(): void {
    toggle.textContent = !on ? 'OFF' : failed && !rows.length ? 'ERROR' : !rows.length ? 'LOADING' : 'ON';
    toggle.classList.toggle('active', on);
    toggle.setAttribute('aria-pressed', String(on));
    toggle.setAttribute('aria-label', `Petrol stations: ${toggle.textContent}`);
    card.classList.toggle('is-open', on);
    card.lastElementChild!.toggleAttribute('hidden', !on);
    if (failed && !rows.length) note.textContent = 'Prices unavailable. Switch off and on to retry.';
    else if (loading && !rows.length) note.textContent = 'Loading…';
    else
      note.textContent = `${rows.length.toLocaleString('en-US')} stations\nPetrol 95: 🟢 cheaper 🟡 middle 🔴 dearer\nTap a dot for prices.\nSource: MITECO, ${date}`;
  }

  function data() {
    return {
      type: 'FeatureCollection' as const,
      features: rows.map((r, i) => {
        const price = num(r['Precio Gasolina 95 E5']);
        const colour = !price ? '#9aa4ad' : price <= cuts[0]! ? '#35d07f' : price <= cuts[1]! ? '#ffd23f' : '#ff5a5a';
        return {
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: [num(r['Longitud (WGS84)']), num(r['Latitud'])] },
          properties: { i, colour },
        };
      }),
    };
  }

  function draw(): void {
    label();
    try {
      if (!on || !shown || !rows.length) {
        popup?.remove();
        if (map.getLayer(ID)) map.removeLayer(ID);
        if (map.getSource(ID)) map.removeSource(ID);
        return;
      }
      if (!map.getSource(ID)) map.addSource(ID, { type: 'geojson', data: data() });
      if (!map.getLayer(ID))
        map.addLayer({
          id: ID,
          type: 'circle',
          source: ID,
          paint: {
            'circle-color': ['get', 'colour'],
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 1.5, 9, 4, 13, 8],
            'circle-stroke-color': '#081016',
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 0, 9, 1],
          },
        });
    } catch {
      // The style is between looks: 'style.load' draws again.
    }
  }

  async function load(): Promise<void> {
    if (!on || !shown || loading || Date.now() - at < REFRESH_MS) return;
    loading = true;
    failed = false;
    label();
    try {
      const res = await fetch(URL_ALL, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { Fecha?: string; ListaEESSPrecio?: Row[] };
      const list = (body.ListaEESSPrecio ?? []).filter(
        r => Number.isFinite(num(r['Latitud'])) && Number.isFinite(num(r['Longitud (WGS84)'])),
      );
      if (!list.length) throw new Error('no stations');
      rows = list;
      date = body.Fecha ?? '';
      at = Date.now();
      const prices = list.map(r => num(r['Precio Gasolina 95 E5'])).filter(p => p > 0).sort((a, b) => a - b);
      cuts = [prices[Math.floor(prices.length / 3)] ?? 0, prices[Math.floor((prices.length * 2) / 3)] ?? 0];
      popup?.remove();
      map.getSource<GeoJSONSource>(ID)?.setData(data());
    } catch (e) {
      console.warn('[spain-fuel]', e);
      failed = true;
    }
    loading = false;
    draw();
  }

  function update(): void {
    const { lng, lat } = map.getCenter().wrap();
    const next = map.getZoom() >= MIN_ZOOM && inSpain(lng, lat);
    if (next === shown) return;
    shown = next;
    draw();
    void load();
  }

  toggle.addEventListener('click', () => {
    on = !on;
    draw();
    void load();
  });
  map.on('moveend', update);
  map.on('style.load', draw);
  window.setInterval(() => {
    if (!document.hidden && !failed) void load();
  }, 60_000);

  map.on('click', event => {
    if (!map.getLayer(ID)) return;
    const { x, y } = event.point;
    const hit = map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: [ID] })[0];
    const r = hit && rows[Number(hit.properties?.i)];
    if (!r) return;
    const price = (name: string, key: string) => (r[key] ? `${name}: ${num(r[key]).toFixed(3)} €/L` : '');
    const content = document.createElement('div');
    [
      r['Rótulo'] || 'Petrol station',
      [r['Dirección'], r['Municipio']].filter(Boolean).join(', '),
      price('Petrol 95', 'Precio Gasolina 95 E5'),
      price('Diesel', 'Precio Gasoleo A'),
      r['Horario'] ? `Hours: ${r['Horario']}` : '',
    ]
      .filter(Boolean)
      .forEach((line, n) => {
        const node = document.createElement(n ? 'div' : 'strong');
        node.textContent = line!;
        content.append(node);
      });
    popup?.remove();
    popup = new maplibregl.Popup({ className: 'spain-popup', closeButton: false })
      .setLngLat([num(r['Longitud (WGS84)']), num(r['Latitud'])])
      .setDOMContent(content)
      .addTo(map);
  });

  label();
}
