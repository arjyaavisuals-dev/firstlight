// Life around the chosen plane in the 3D view: other aircraft where they would really be seen,
// and the names of towns, airports and peaks on the ground.
import type { Map as MapLibreMap, MapSourceDataEvent } from 'maplibre-gl';
import { plane3DIsFlat } from './plane-3d';
import { travel } from './plane-3d-camera';
import { cameraAltOf } from './plane-3d-view';
import { sunPosition } from './sun';

const RAD = Math.PI / 180;
const EARTH_M = 6_371_000;
const M_PER_DEG = 111_195;
const FONT = '"JetBrains Mono", ui-monospace, monospace';
const SOURCE = 'nearby-places';
const TRAFFIC_RANGE_M = 150_000;
const PLACE_RANGE_M = 90_000;
const MAX_PLANE_TAGS = 8;
const MAX_PLACES = 12;
const KEYS = ['commercial_flights', 'private_flights', 'private_jets', 'military_flights'];
/** Aircraft reported further than this from the camera cannot have flown into range, degrees of latitude. */
const NEAR_DEG = 3;
/** How often things that change slowly (who is near, the sun, the chosen plane) are looked up again, ms. */
const SLOW_MS = 1000;

type Flight = {
  lat: number; lng: number; alt?: number; heading?: number; speed_knots?: number | null;
  icao24?: string; callsign?: string; grounded?: boolean; at: number;
};
type Place = { name: string; lng: number; lat: number; rank: number; peak: boolean; airport: boolean };
type Box = [number, number, number, number];

export function addNearby(map: MapLibreMap): void {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const flights = new Map<string, Flight>();
  let places: Place[] = [];
  let open = false;
  let loadTimer = 0;
  let placeTimer = 0;
  /** New place tiles have arrived since they were last read. */
  let placesStale = true;
  /** Looked up once a second, not every frame. */
  let nearby: Flight[] = [];
  let slowAt = 0;
  let night = false;
  let own: string | undefined;
  let ownCall: string | null | undefined;
  /** Measuring text is slow, and the same labels come back every frame. */
  const widths = new Map<string, number>();

  async function load(): Promise<void> {
    try {
      const res = await fetch('/api/flights', { signal: AbortSignal.timeout(75_000) });
      if (!res.ok) return;
      const data = await res.json();
      const at = Math.min(Date.now(), Date.parse(data.timestamp ?? '') || Date.now());
      for (const key of KEYS) {
        for (const f of (data[key] ?? []) as Flight[]) {
          if (!Number.isFinite(f.lat) || !Number.isFinite(f.lng)) continue;
          flights.set(f.icao24 || f.callsign || `${f.lat},${f.lng}`, { ...f, at });
        }
      }
      for (const [id, f] of flights) if (Date.now() - f.at > 360_000) flights.delete(id);
      slowAt = 0;
    } catch (err) {
      console.warn('[nearby] no traffic', err);
    }
  }

  /** Read place names from vector tiles. The layers draw nothing: they only make the tiles load. */
  function readPlaces(): void {
    try {
      if (!map.getSource(SOURCE)) {
        map.addSource(SOURCE, { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '&copy; OpenStreetMap contributors, OpenFreeMap' });
        placesStale = true;
      }
      for (const layer of ['place', 'aerodrome_label', 'mountain_peak']) {
        const id = `${SOURCE}-${layer}`;
        if (!map.getLayer(id)) {
          // A filter that matches nothing: no shapes are built or drawn.
          map.addLayer({ id, type: 'circle', source: SOURCE, 'source-layer': layer, filter: ['literal', false] });
        }
      }
      if (!placesStale) return;
      placesStale = false;
      const found = new Map<string, Place>();
      for (const layer of ['place', 'aerodrome_label', 'mountain_peak']) {
        for (const f of map.querySourceFeatures(SOURCE, { sourceLayer: layer })) {
          if (f.geometry.type !== 'Point') continue;
          const p = f.properties as Record<string, string | number | undefined>;
          if (layer === 'place' && !['city', 'town', 'village'].includes(String(p.class))) continue;
          const name = String(p.name_en || p['name:latin'] || p.name || '');
          if (!name) continue;
          const peak = layer === 'mountain_peak';
          const airport = layer === 'aerodrome_label';
          if (airport && !p.iata) continue;
          const rank = airport ? 1 : p.class === 'city' ? 0 : p.class === 'town' ? 2 : peak ? 3 : 4;
          const [lng, lat] = f.geometry.coordinates;
          found.set(`${layer}:${name}`, {
            name: airport ? `${p.iata} · ${name}` : peak && p.ele ? `${name} ${Math.round(Number(p.ele))} m` : name,
            lng, lat, rank, peak, airport,
          });
        }
      }
      places = [...found.values()];
    } catch {
      /* the style is being replaced: the next read tries again */
    }
  }

  function draw(): void {
    if (!open || !plane3DIsFlat() || !ctx) return;
    if (!canvas.isConnected) map.getCanvasContainer().append(canvas);
    const { clientWidth: width, clientHeight: height } = map.getCanvas();
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Where the camera really is: behind the map's centre and above it.
    const c = map.getCenter();
    const center = { lng: c.lng, lat: c.lat };
    const bearing = map.getBearing();
    const pitch = map.getPitch();
    const camAlt = cameraAltOf({ center, zoom: map.getZoom(), bearing, pitch }, height);
    const cam = travel(c.lat, c.lng, bearing + 180, camAlt * Math.tan(pitch * RAD));
    const b = bearing * RAD;
    const tilt = (pitch - 90) * RAD;
    const right = [Math.cos(b), -Math.sin(b), 0];
    const up = [-Math.sin(tilt) * Math.sin(b), -Math.sin(tilt) * Math.cos(b), Math.cos(tilt)];
    const fwd = [Math.cos(tilt) * Math.sin(b), Math.cos(tilt) * Math.cos(b), Math.sin(tilt)];
    const fov = (map as unknown as { transform: { fov?: number } }).transform.fov ?? 36.87;
    const tanY = Math.tan((fov * RAD) / 2);
    const tanX = (tanY * width) / height;
    const dot = (a: number[], v: number[]) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2];

    /** A point in the world on the screen, or null if it is behind the camera or out of range. */
    const see = (lng: number, lat: number, alt: number, max: number) => {
      const e = (((lng - cam.lng + 540) % 360) - 180) * M_PER_DEG * Math.cos(cam.lat * RAD);
      const n = (lat - cam.lat) * M_PER_DEG;
      const flat = Math.hypot(e, n);
      if (flat > max) return null;
      // The Earth curves away under distant things.
      const local = [e, n, alt - camAlt - (flat * flat) / (2 * EARTH_M)];
      const depth = dot(local, fwd);
      if (depth <= 1) return null;
      return {
        x: ((dot(local, right) / (depth * tanX) + 1) / 2) * width,
        y: ((1 - dot(local, up) / (depth * tanY)) / 2) * height,
        range: Math.hypot(...local),
      };
    };
    const inside = (x: number, y: number) => x > 0 && x < width && y > 0 && y < height;
    const taken: Box[] = [];
    const label = (text: string, x: number, y: number, color: string) => {
      ctx.font = `600 10px ${FONT}`;
      let w = widths.get(text);
      if (w === undefined) {
        if (widths.size > 500) widths.clear();
        w = ctx.measureText(text).width + 10;
        // Until the font has loaded the width is only a stand-in, so it is not kept.
        if (document.fonts.status === 'loaded') widths.set(text, w);
      }
      const box: Box = [x - w / 2, y - 8, w, 16];
      if (taken.some(([l, t, tw, th]) => box[0] < l + tw && box[0] + w > l && box[1] < t + th && box[1] + 16 > t)) return false;
      taken.push(box);
      ctx.fillStyle = 'rgba(12, 22, 28, 0.72)';
      ctx.fillRect(...box);
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 0.5);
      return true;
    };

    const now = Date.now();
    if (now - slowAt > SLOW_MS) {
      slowAt = now;
      night = sunPosition(new Date(), c.lat, c.lng).elevationDeg < -4;
      own = document.querySelector('#plane [data-k="hex"]')?.textContent?.toLowerCase();
      ownCall = document.querySelector('#plane [data-k="call"]')?.textContent;
      const lngDeg = NEAR_DEG / Math.max(0.05, Math.cos(cam.lat * RAD));
      nearby = [...flights.values()].filter(f => Math.abs(f.lat - cam.lat) < NEAR_DEG && Math.abs(((f.lng - cam.lng + 540) % 360) - 180) < lngDeg);
    }

    // Ground names.
    let shown = 0;
    const near = places
      .map(p => ({ p, s: see(p.lng, p.lat, 0, PLACE_RANGE_M) }))
      // Height moves a point up or down, hardly sideways, so one far off to a side can be left out early.
      .filter(v => v.s !== null && v.s.x > -width / 2 && v.s.x < width * 1.5)
      .sort((a, z) => a.p.rank - z.p.rank || a.s!.range - z.s!.range);
    for (const { p, s } of near) {
      if (shown >= MAX_PLACES) break;
      // The map's own projection follows the terrain, so the pin stands on the ground.
      const at = map.project([p.lng, p.lat]);
      if (!inside(at.x, at.y)) continue;
      ctx.globalAlpha = Math.max(0.35, 1 - s!.range / PLACE_RANGE_M);
      const color = p.airport ? '#7fe3f0' : p.peak ? '#ffd9a0' : '#ffffff';
      if (label(p.name, at.x, at.y - 26, color)) {
        shown++;
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(at.x, at.y - 18);
        ctx.lineTo(at.x, at.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(at.x, at.y, 2, 0, 2 * Math.PI);
        ctx.fill();
      }
    }

    // Other aircraft. The chosen one is already drawn as the model.
    const traffic = [];
    for (const f of nearby) {
      if (f.grounded || !f.alt || (own && f.icao24?.toLowerCase() === own) || (ownCall && f.callsign === ownCall)) continue;
      const metres = (f.speed_knots ?? 0) * 0.514444 * Math.min(600, (now - f.at) / 1000);
      const heading = f.heading ?? 0;
      const pos = travel(f.lat, f.lng, heading, metres);
      const s = see(pos.lng, pos.lat, f.alt, TRAFFIC_RANGE_M);
      if (s && inside(s.x, s.y)) traffic.push({ f, s, pos, heading });
    }
    traffic.sort((a, z) => a.s.range - z.s.range);
    let tags = 0;
    for (const { f, s, pos, heading } of traffic) {
      const fade = Math.max(0.3, 1 - s.range / TRAFFIC_RANGE_M);
      const size = Math.max(5, Math.min(26, 90_000 / s.range));
      const nose = travel(pos.lat, pos.lng, heading, 2000);
      const ahead = see(nose.lng, nose.lat, f.alt!, TRAFFIC_RANGE_M + 2000);
      const angle = ahead ? Math.atan2(ahead.y - s.y, ahead.x - s.x) : 0;

      // High and fast aircraft leave a contrail that thins out behind them.
      if (f.alt! > 8000) {
        const back = travel(pos.lat, pos.lng, heading + 180, 9000);
        const tail = see(back.lng, back.lat, f.alt!, TRAFFIC_RANGE_M + 9000);
        if (tail) {
          const trail = ctx.createLinearGradient(s.x, s.y, tail.x, tail.y);
          trail.addColorStop(0, `rgba(255,255,255,${(night ? 0.2 : 0.75) * fade})`);
          trail.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.globalAlpha = 1;
          ctx.strokeStyle = trail;
          ctx.lineWidth = Math.max(1, size / 9);
          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(tail.x, tail.y);
          ctx.stroke();
        }
      }

      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(angle);
      ctx.globalAlpha = fade;
      ctx.fillStyle = night ? '#5b6675' : '#f4f7fa';
      ctx.beginPath();
      // Fuselage, swept wings and tailplane, nose toward +x.
      for (const [x, y] of [[0.5, 0], [0.4, 0.05], [0.08, 0.06], [-0.15, 0.48], [-0.24, 0.48], [-0.12, 0.06], [-0.36, 0.05], [-0.47, 0.19], [-0.52, 0.19], [-0.47, 0], [-0.52, -0.19], [-0.47, -0.19], [-0.36, -0.05], [-0.12, -0.06], [-0.24, -0.48], [-0.15, -0.48], [0.08, -0.06], [0.4, -0.05]]) ctx.lineTo(x * size, y * size);
      ctx.fill();
      // At night: red on the left wingtip, green on the right, and a double white strobe.
      if (night) {
        ctx.globalAlpha = 1;
        const lamp = (x: number, y: number, color: string) => {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(x * size, y * size, 1.6, 0, 2 * Math.PI);
          ctx.fill();
        };
        lamp(-0.2, -0.48, '#ff4040');
        lamp(-0.2, 0.48, '#3dff7a');
        const beat = (now + s.x * 7) % 1400;
        if (beat < 70 || (beat > 160 && beat < 230)) lamp(0, 0, '#ffffff');
      }
      ctx.restore();

      ctx.globalAlpha = fade;
      const name = f.callsign || f.icao24?.toUpperCase() || 'Aircraft';
      const level = `FL${String(Math.round(f.alt! / 30.48)).padStart(3, '0')}`;
      if (tags < MAX_PLANE_TAGS && label(`${name} ${level} · ${Math.round(s.range / 1000)} km`, s.x, s.y + size / 2 + 12, '#e4eef1')) tags++;
    }
    ctx.globalAlpha = 1;
  }

  map.on('sourcedata', (e: MapSourceDataEvent) => {
    if (e.sourceId === SOURCE && e.tile) placesStale = true;
  });

  window.addEventListener('plane-3d-look', event => {
    open = (event as CustomEvent<{ open: boolean }>).detail.open;
    window.clearInterval(loadTimer);
    window.clearInterval(placeTimer);
    if (open) {
      placesStale = true;
      slowAt = 0;
      void load();
      loadTimer = window.setInterval(() => void load(), 120_000);
      placeTimer = window.setInterval(readPlaces, 2000);
      return;
    }
    canvas.remove();
    places = [];
    nearby = [];
    try {
      for (const layer of ['place', 'aerodrome_label', 'mountain_peak']) {
        if (map.getLayer(`${SOURCE}-${layer}`)) map.removeLayer(`${SOURCE}-${layer}`);
      }
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    } catch {
      /* the style is being replaced */
    }
  });
  map.on('render', draw);
}
