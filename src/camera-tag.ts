// Small tags beside the traffic cameras at city zoom: a dark box, a cyan bar, a code and a region,
// with a leader line down to corner brackets around the camera.
// The tags have their own source, copied from the cameras layer, so that layer can come and go freely.
import type { GeoJSONSource, Map as MapLibreMap, MapGeoJSONFeature } from 'maplibre-gl';

const CAMERAS = 'cameras';
const ID = 'camera-tags';
const MIN_ZOOM = 11;
const SCALE = 3;
const FONT = '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace';
/** Half the side of the bracket square around a camera. */
const HALF = 18;

type Points = { type: 'FeatureCollection'; features: { type: 'Feature'; geometry: { type: 'Point'; coordinates: [number, number] }; properties: { id: number } }[] };

function region(lng: number, lat: number): string {
  if (lng > 120) return 'KR';
  if (lng > 0) return 'PL';
  if (lng > -80) return 'NYC';
  return lng < -121 && lat < 38.5 ? 'SF' : 'NV';
}

/** Tag at the top left, camera centre HALF px in from the bottom right, a leader line between. */
function draw(code: string, place: string): ImageData {
  const ctx = document.createElement('canvas').getContext('2d')!;
  const big = `600 10px ${FONT}`, small = `500 8.5px ${FONT}`;
  ctx.font = big;
  const codeWidth = ctx.measureText(code).width;
  ctx.font = small;
  const boxWidth = Math.ceil(8 + codeWidth + 5 + ctx.measureText(place).width + 5), boxHeight = 17;
  const cx = boxWidth + 10 + HALF, cy = boxHeight + 12;
  const width = cx + HALF, height = cy + HALF;
  ctx.canvas.width = width * SCALE;
  ctx.canvas.height = height * SCALE;
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = 'rgba(12, 22, 28, 0.82)';
  ctx.beginPath();
  ctx.roundRect(0, 0, boxWidth, boxHeight, 2.5);
  ctx.fill();
  ctx.fillStyle = '#45cfe0';
  ctx.fillRect(0, 2, 2, boxHeight - 4);
  ctx.textBaseline = 'middle';
  ctx.font = big;
  ctx.fillStyle = '#e4eef1';
  ctx.fillText(code, 8, boxHeight / 2 + 0.5);
  ctx.font = small;
  ctx.fillStyle = '#93a7ae';
  ctx.fillText(place, 8 + codeWidth + 5, boxHeight / 2 + 0.5);

  ctx.strokeStyle = 'rgba(69, 207, 224, 0.8)';
  ctx.lineWidth = 1;
  // Leader line: from the tag's lower right corner to the brackets.
  ctx.beginPath();
  ctx.moveTo(boxWidth + 1, boxHeight - 1);
  ctx.lineTo(cx - HALF + 1, cy - 2);
  ctx.stroke();
  // The four corners around the camera.
  const edge = HALF - 1, arm = 6;
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = cx + dx * edge, y = cy + dy * edge;
    ctx.beginPath();
    ctx.moveTo(x - dx * arm, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y - dy * arm);
    ctx.stroke();
  }
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

export function addCameraTags(map: MapLibreMap): void {
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.href = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;600&display=swap';
  let fontReady = false;
  const ready = () => {
    void Promise.all([document.fonts.load(`600 10px ${FONT}`), document.fonts.load(`500 8.5px ${FONT}`)])
      .catch(() => {})
      .then(() => {
        fontReady = true;
      });
  };
  font.addEventListener('load', ready);
  font.addEventListener('error', ready);
  document.head.append(font);

  let copied: unknown = null;

  function sync(): void {
    try {
      if (!map.getLayer('cameras-icon')) {
        if (map.getLayer(ID)) map.removeLayer(ID);
        if (map.getSource(ID)) map.removeSource(ID);
        copied = null;
        return;
      }
      const data = (map.getSource(CAMERAS)?.serialize() as { data?: Points } | undefined)?.data;
      if (!fontReady || !data || (data === copied && map.getLayer(ID))) return;
      const tags = {
        type: 'FeatureCollection' as const,
        features: data.features.map(f => {
          const [lng, lat] = f.geometry.coordinates;
          const code = `CAM${String(f.properties.id % 1_000_000_000).padStart(4, '0')}`;
          return { ...f, properties: { id: f.properties.id, tag: `camtag|${code}|${region(lng, lat)}` } };
        }),
      };
      const source = map.getSource<GeoJSONSource>(ID);
      if (source) source.setData(tags);
      else map.addSource(ID, { type: 'geojson', data: tags });
      if (!map.getLayer(ID))
        map.addLayer({
          id: ID,
          type: 'symbol',
          source: ID,
          minzoom: MIN_ZOOM,
          // The offset puts the bracket centre, not the image corner, on the camera.
          layout: { 'icon-image': ['get', 'tag'], 'icon-anchor': 'bottom-right', 'icon-offset': [HALF, HALF] },
          paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], MIN_ZOOM, 0, MIN_ZOOM + 0.5, 1] },
        });
      copied = data;
    } catch {
      // The style is between looks: the next tick tries again.
    }
  }
  window.setInterval(sync, 500);

  // Each tag is drawn the first time it comes into view.
  map.on('styleimagemissing', e => {
    const [prefix, code, place] = e.id.split('|');
    if (prefix === 'camtag' && !map.hasImage(e.id)) map.addImage(e.id, draw(code, place), { pixelRatio: SCALE });
  });

  // A click on a tag is passed on as a click on its camera.
  let passing = false;
  map.on('click', e => {
    if (passing || !map.getLayer(ID) || !map.getLayer('cameras-icon')) return;
    // The brackets surround the camera: a click on the camera itself is already handled by its layer.
    const { x, y } = e.point;
    if (map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['cameras-icon'] }).length) return;
    const hit: MapGeoJSONFeature | undefined = map.queryRenderedFeatures(e.point, { layers: [ID] })[0];
    if (!hit || hit.geometry.type !== 'Point') return;
    const [lng, lat] = hit.geometry.coordinates;
    const point = map.project([lng, lat]);
    passing = true;
    map.fire('click', { point, lngLat: map.unproject(point), originalEvent: e.originalEvent });
    passing = false;
  });
}
