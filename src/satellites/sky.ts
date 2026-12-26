// Satellites in the sky of the 3D view, each where it would be seen from the plane, with the four
// corners and small tag the traffic cameras have. Day and night, only while the Satellites layer is on.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { plane3DIsFlat } from '../plane-3d';

const RAD = Math.PI / 180;
const EARTH_KM = 6371;
/** The most tags on screen at once: the nearest satellites get them, the rest are icons alone. */
const MAX_TAGS = 20;
const FONT = '"JetBrains Mono", ui-monospace, monospace';

type Data = { features: { geometry: { coordinates: [number, number] }; properties: { name: string; km: number; c: string } }[] };
type Seen = { x: number; y: number; range: number; name: string; color: string };

const earthFixed = (lng: number, lat: number, km: number) => {
  const r = EARTH_KM + km;
  return [r * Math.cos(lat * RAD) * Math.cos(lng * RAD), r * Math.cos(lat * RAD) * Math.sin(lng * RAD), r * Math.sin(lat * RAD)];
};
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function addSatelliteSky(map: MapLibreMap): void {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let drawn = false;

  /** The satellite icon, 22 px wide: two solar panels, a body and a dish, tilted as in flight. */
  const icon = (x: number, y: number, color: string) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-35 * RAD);
    // A dark edge keeps it clear against a bright sky.
    ctx.shadowColor = '#02101a';
    ctx.shadowBlur = 3;
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#e4eef1';
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(4, 0);
    ctx.stroke();
    for (const left of [-11, 4.5]) {
      ctx.fillStyle = '#123a63';
      ctx.fillRect(left, -3.5, 6.5, 7);
      ctx.strokeStyle = color;
      ctx.strokeRect(left, -3.5, 6.5, 7);
      ctx.beginPath();
      ctx.moveTo(left + 3.25, -3.5);
      ctx.lineTo(left + 3.25, 3.5);
      ctx.moveTo(left, 0);
      ctx.lineTo(left + 6.5, 0);
      ctx.stroke();
    }
    ctx.fillStyle = '#e4eef1';
    ctx.fillRect(-2.5, -3.5, 5, 7);
    ctx.fillStyle = color;
    ctx.fillRect(-2.5, -1, 5, 2);
    // The dish, below the body.
    ctx.strokeStyle = '#e4eef1';
    ctx.beginPath();
    ctx.moveTo(0, 3.5);
    ctx.lineTo(0, 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 9, 3, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
    ctx.restore();
  };

  /** The satellites above the horizon that fall inside the picture, nearest first. */
  const look = (data: Data, width: number, height: number): Seen[] => {
    const { lng, lat } = map.getCenter();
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

    const seen: Seen[] = [];
    for (const f of data.features) {
      const [sLng, sLat] = f.geometry.coordinates;
      const at = earthFixed(sLng, sLat, f.properties.km);
      const away = [at[0] - me[0], at[1] - me[1], at[2] - me[2]];
      // East, north and up, as the viewer has them.
      const local = [dot(away, east), dot(away, north), dot(away, zenith)];
      const depth = dot(local, forward);
      if (local[2] <= 0 || depth <= 0) continue;
      const x = ((dot(local, right) / (depth * tanX) + 1) / 2) * width;
      const y = ((1 - dot(local, up) / (depth * tanY)) / 2) * height;
      if (x < 0 || x > width || y < 0 || y > height) continue;
      seen.push({ x, y, range: Math.hypot(...away), name: f.properties.name, color: f.properties.c });
    }
    return seen.sort((a, b) => a.range - b.range);
  };

  /** The four corners, a leader line and the tag, as on the cameras. */
  const tag = (s: Seen, taken: number[][]) => {
    const name = s.name.slice(0, 18);
    const far = `${Math.round(s.range).toLocaleString('en-US')} km`;
    ctx.font = `600 10px ${FONT}`;
    const nameWidth = ctx.measureText(name).width;
    ctx.font = `500 8.5px ${FONT}`;
    const w = Math.ceil(8 + nameWidth + 5 + ctx.measureText(far).width + 5);
    const h = 17;
    const half = 14;
    const left = s.x - half - 10 - w;
    const top = s.y - half - 14 - h;
    // A tag that would cover another is left out: the icon still shows.
    if (taken.some(([l, t, tw]) => left < l + tw && left + w > l && top < t + h && top + h > t)) return;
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

    ctx.strokeStyle = 'rgba(69, 207, 224, 0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left + w + 1, top + h - 1);
    ctx.lineTo(s.x - half, s.y - half);
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = s.x + dx * half;
      const y = s.y + dy * half;
      ctx.moveTo(x - dx * 5, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y - dy * 5);
    }
    ctx.stroke();
  };

  map.on('render', () => {
    const data = plane3DIsFlat()
      ? (map.getSource('satellites')?.serialize() as { data?: Data } | undefined)?.data
      : undefined;
    if (!data) {
      if (drawn) ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawn = false;
      return;
    }
    if (!canvas.isConnected) map.getCanvasContainer().append(canvas);
    const { clientWidth: width, clientHeight: height } = map.getCanvas();
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const taken: number[][] = [];
    for (const s of look(data, width, height)) {
      icon(s.x, s.y, s.color);
      if (taken.length < MAX_TAGS) tag(s, taken);
    }
    drawn = true;
  });
}
