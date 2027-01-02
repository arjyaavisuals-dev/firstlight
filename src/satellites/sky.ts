// Satellites in the sky of the 3D view and of street view, each where it would be seen from the
// plane or the street, with the four corners and small tag the traffic cameras have. Day and night,
// only while the Satellites layer is on.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { plane3DIsFlat } from '../plane-3d';
import { streetObserver } from '../street-view';
import { overlayRatio } from '../device';

const RAD = Math.PI / 180;
const EARTH_KM = 6371;
/** The most tags on screen at once: the nearest satellites get them, the rest are dots. */
const MAX_TAGS = 20;
const FONT = '"JetBrains Mono", ui-monospace, monospace';
/** A satellite this far under the horizon cannot rise above it before its next position, km. */
const BELOW_KM = 100;

type Data = { features: { geometry: { coordinates: [number, number] }; properties: { n: number; name: string; km: number; c: string } }[] };
type Seen = { id: number; x: number; y: number; range: number; name: string; color: string };
/** A satellite gliding from where it was drawn to the newest position it was given. */
type Track = { from: number[]; to: number[]; start: number; ms: number };

const earthFixed = (lng: number, lat: number, km: number) => {
  const r = EARTH_KM + km;
  return [r * Math.cos(lat * RAD) * Math.cos(lng * RAD), r * Math.cos(lat * RAD) * Math.sin(lng * RAD), r * Math.sin(lat * RAD)];
};
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const between = (t: Track, now: number) => {
  const k = Math.min(1, (now - t.start) / t.ms);
  return t.from.map((v, i) => v + (t.to[i] - v) * k);
};

export function addSatelliteSky(map: MapLibreMap): void {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let drawn = false;
  const tracks = new Map<number, Track>();
  /** Who had a tag in the last frame: they keep it, so tags do not jump between neighbours. */
  let tagged = new Set<number>();
  /** Positions in space, worked out once for each batch that arrives, not every frame. */
  const placed = new WeakMap<Data['features'], number[][]>();
  /** Measuring text is slow, and the same words come back every frame. */
  const widths = new Map<string, number>();

  const measure = (text: string) => {
    const key = `${ctx.font}|${text}`;
    let w = widths.get(key);
    if (w === undefined) {
      w = ctx.measureText(text).width;
      if (widths.size > 4000) widths.clear();
      // Until the font has loaded the width is only a stand-in, so it is not kept.
      if (document.fonts.status === 'loaded') widths.set(key, w);
    }
    return w;
  };

  /** Where a satellite is drawn now. Positions arrive in steps; this moves evenly from one to the next. */
  const glide = (id: number, to: number[], now: number): number[] => {
    const t = tracks.get(id);
    // New, or not drawn for a long while: start where it is.
    if (!t || now - t.start > 10_000) {
      tracks.set(id, { from: to, to, start: now, ms: 1000 });
      return to;
    }
    if (to !== t.to && to.some((v, i) => v !== t.to[i])) {
      // Take as long as the last step took to arrive.
      const next = { from: between(t, now), to, start: now, ms: Math.min(5000, Math.max(200, now - t.start)) };
      tracks.set(id, next);
      return next.from;
    }
    return between(t, now);
  };

  /** The satellites above the horizon that fall inside the picture, nearest first. */
  const look = (data: Data, width: number, height: number): Seen[] => {
    const now = performance.now();
    // In street view the map's centre is a point in the air ahead: look from where the viewer stands.
    const { lng, lat } = streetObserver() ?? map.getCenter();
    const me = earthFixed(lng, lat, 0);
    const east = [-Math.sin(lng * RAD), Math.cos(lng * RAD), 0];
    const north = [-Math.sin(lat * RAD) * Math.cos(lng * RAD), -Math.sin(lat * RAD) * Math.sin(lng * RAD), Math.cos(lat * RAD)];
    const zenith = me.map(v => v / EARTH_KM);
    const bearing = map.getBearing() * RAD;
    const tilt = (map.getPitch() - 90) * RAD;
    const right = [Math.cos(bearing), -Math.sin(bearing), 0];
    const up = [-Math.sin(tilt) * Math.sin(bearing), -Math.sin(tilt) * Math.cos(bearing), Math.cos(tilt)];
    const forward = [Math.cos(tilt) * Math.sin(bearing), Math.cos(tilt) * Math.cos(bearing), Math.sin(tilt)];
    const fov = (map as unknown as { transform: { fov?: number } }).transform.fov ?? 36.87;
    const tanY = Math.tan((fov * RAD) / 2);
    const tanX = (tanY * width) / height;

    let targets = placed.get(data.features);
    if (!targets) {
      targets = data.features.map(f => earthFixed(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.km));
      placed.set(data.features, targets);
    }

    const seen: Seen[] = [];
    for (let i = 0; i < targets.length; i++) {
      // Well under the horizon: nothing more to work out.
      if (dot(targets[i], zenith) < EARTH_KM - BELOW_KM) continue;
      const { n: id, name, c } = data.features[i].properties;
      const at = glide(id, targets[i], now);
      const away = [at[0] - me[0], at[1] - me[1], at[2] - me[2]];
      // East, north and up, as the viewer has them.
      const local = [dot(away, east), dot(away, north), dot(away, zenith)];
      const depth = dot(local, forward);
      if (local[2] <= 0 || depth <= 0) continue;
      const x = ((dot(local, right) / (depth * tanX) + 1) / 2) * width;
      const y = ((1 - dot(local, up) / (depth * tanY)) / 2) * height;
      if (x < 0 || x > width || y < 0 || y > height) continue;
      seen.push({ id, x, y, range: Math.hypot(...away), name, color: c });
    }
    return seen.sort((a, b) => Number(tagged.has(b.id)) - Number(tagged.has(a.id)) || a.range - b.range);
  };

  /** The four corners, a leader line and the tag, as on the cameras. */
  const tag = (s: Seen, taken: number[][]) => {
    const name = s.name.slice(0, 18);
    const far = `${Math.round(s.range).toLocaleString('en-US')} km`;
    ctx.font = `600 10px ${FONT}`;
    const nameWidth = measure(name);
    ctx.font = `500 8.5px ${FONT}`;
    const w = Math.ceil(8 + nameWidth + 5 + measure(far) + 5);
    const h = 17;
    const half = 9;
    const left = s.x - half - 10 - w;
    const top = s.y - half - 14 - h;
    // A tag that would cover another is left out: the dot still shows.
    if (taken.some(([l, t, tw]) => left < l + tw && left + w > l && top < t + h && top + h > t)) return false;
    taken.push([left, top, w]);

    ctx.fillStyle = 'rgba(12, 22, 28, 0.82)';
    ctx.fillRect(left, top, w, h);
    ctx.fillStyle = '#45cfe0';
    ctx.fillRect(left, top + 2, 2, h - 4);
    ctx.textBaseline = 'middle';
    ctx.font = `600 10px ${FONT}`;
    ctx.fillStyle = '#e4eef1';
    ctx.fillText(name, left + 8, top + h / 2 + 0.5);
    ctx.font = `500 8.5px ${FONT}`;
    ctx.fillStyle = '#93a7ae';
    ctx.fillText(far, left + 8 + nameWidth + 5, top + h / 2 + 0.5);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left + w + 1, top + h - 1);
    ctx.lineTo(s.x - half, s.y - half);
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = s.x + dx * half;
      const y = s.y + dy * half;
      ctx.moveTo(x - dx * 4, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y - dy * 4);
    }
    ctx.stroke();
    return true;
  };

  map.on('render', () => {
    const data = plane3DIsFlat() || streetObserver()
      ? (map.getSource('satellites')?.serialize() as { data?: Data } | undefined)?.data
      : undefined;
    if (!data) {
      if (drawn) ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawn = false;
      return;
    }
    if (!canvas.isConnected) map.getCanvasContainer().append(canvas);
    const { clientWidth: width, clientHeight: height } = map.getCanvas();
    const ratio = overlayRatio();
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const taken: number[][] = [];
    const now = new Set<number>();
    for (const s of look(data, width, height)) {
      ctx.fillStyle = s.color;
      ctx.strokeStyle = '#02020a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 2.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      if (taken.length < MAX_TAGS && tag(s, taken)) now.add(s.id);
    }
    tagged = now;
    drawn = true;
  });
}
