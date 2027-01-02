// The Icebergs layer: the named Antarctic icebergs the US National Ice Center tracks, from
// api/icebergs. Bigger bergs get bigger markers; a click shows one's size and position.
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { Popup } from 'maplibre-gl';
import type { Iceberg } from '../api/_icebergs';
import type { SignalState } from './temperature-legend';
import './icebergs.css';

const ID = 'icebergs';
const ICON = 'iceberg-icon';
const REFRESH_MS = 6 * 60 * 60_000;

const report = (state: SignalState, count?: number) =>
  window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: ID, state, count } }));

/** A tabular iceberg, as Antarctic ones are: flat top, sheer cliffs, and the waterline. */
function icon(): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 66;
  const c = canvas.getContext('2d')!;
  c.scale(3, 3);
  c.lineJoin = c.lineCap = 'round';
  const shape = (points: number[][], fill: string) => {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  };
  const outline = [[3, 9], [9, 4], [22, 3], [29, 8], [28, 16], [4, 16]];
  shape(outline, '#8cc9de');
  c.strokeStyle = '#0a2a3a';
  c.lineWidth = 2;
  c.stroke();
  shape(outline, '#8cc9de');
  shape([[3, 9], [9, 4], [22, 3], [29, 8], [18, 10]], '#ffffff'); // the flat top
  shape([[3, 9], [18, 10], [17, 16], [4, 16]], '#d3eef6'); // the lit cliff
  c.beginPath();
  c.moveTo(1.5, 18);
  c.quadraticCurveTo(6, 16.5, 10, 18.5);
  c.quadraticCurveTo(16, 21, 22, 18.5);
  c.quadraticCurveTo(26, 16.5, 30.5, 18);
  c.strokeStyle = '#2f9fc4';
  c.lineWidth = 1.5;
  c.stroke();
  return c.getImageData(0, 0, canvas.width, canvas.height);
}

export function addIcebergs(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let bergs: Iceberg[] = [];
  let timer = 0;
  const popup = new Popup({ className: 'iceberg-popup', closeButton: true, maxWidth: '240px' });

  function draw(): void {
    if (!bergs.length) return;
    const data = {
      type: 'FeatureCollection' as const,
      features: bergs.map((b, i) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [b.lng, b.lat] },
        properties: { i, length: b.lengthNm ?? 0 },
      })),
    };
    if (!map.hasImage(ICON)) map.addImage(ICON, icon(), { pixelRatio: 3 });
    const source = map.getSource<GeoJSONSource>(ID);
    if (source) source.setData(data);
    else map.addSource(ID, { type: 'geojson', data });
    if (!map.getLayer(ID))
      map.addLayer({
        id: ID,
        type: 'symbol',
        source: ID,
        layout: {
          'icon-image': ICON,
          'icon-size': ['interpolate', ['linear'], ['get', 'length'], 5, 0.75, 20, 1, 60, 1.4],
          'icon-allow-overlap': true,
        },
      });
  }

  async function load(): Promise<void> {
    if (!bergs.length) report('load');
    try {
      const res = await fetch('/api/icebergs', { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      bergs = ((await res.json()) as { icebergs: Iceberg[] }).icebergs;
      popup.remove();
      if (on && ready) draw();
      if (on) report('ok', bergs.length);
    } catch (e) {
      console.warn('[icebergs]', e);
      if (on) report('fail');
    }
  }

  function start(): void {
    window.dispatchEvent(new Event('stop-spin'));
    if (map.getCenter().lat > -45) map.easeTo({ center: [-45, -68], zoom: map.getContainer().clientWidth < 700 ? 0.5 : 1.3, duration: 2200 });
    draw();
    void load();
    timer = window.setInterval(() => void load(), REFRESH_MS);
  }

  function stop(): void {
    window.clearInterval(timer);
    popup.remove();
    if (map.getLayer(ID)) map.removeLayer(ID);
    if (map.getSource(ID)) map.removeSource(ID);
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  // A new look drops the style's sources, layers and images.
  map.on('style.load', () => {
    if (ready && on) draw();
  });

  map.on('click', e => {
    if (!on || !map.getLayer(ID)) return;
    const hit = map.queryRenderedFeatures(e.point, { layers: [ID] })[0];
    const b = hit && bergs[hit.properties.i as number];
    if (!b) return;
    const card = document.createElement('div');
    const line = (tag: string, words: string) => {
      card.appendChild(document.createElement(tag)).textContent = words;
    };
    line('strong', `Iceberg ${b.name}`);
    if (b.lengthNm !== null && b.widthNm !== null) line('p', `${b.lengthNm} × ${b.widthNm} nautical miles`);
    line('p', `${b.lat.toFixed(2)}, ${b.lng.toFixed(2)}`);
    if (b.remarks) line('p', b.remarks);
    if (b.updated) line('p', `Updated ${b.updated}`);
    line('small', 'US National Ice Center');
    popup.setLngLat([b.lng, b.lat]).setDOMContent(card).addTo(map);
  });

  const button = document.createElement('button');
  button.id = ID;
  button.type = 'button';
  button.textContent = 'Icebergs';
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
