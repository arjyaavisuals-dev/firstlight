// Live aircraft layer, ported from Aegis Martin (MIT License).
//
// The planes are drawn on their own canvas over the map, not as a MapLibre
// layer. A GeoJSON layer is cut into tiles, and during a zoom MapLibre keeps
// showing old tiles until new ones are ready, so planes freeze or vanish.
// Because of that the map cannot tell us which plane was clicked: pick() works it
// out from the same positions the canvas is drawn from.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { haversineKm } from '../api/_route-math';
import { carryS, groundPx, keepMs, liftOf, phaseOf, stepLift } from './ground-flight';
import { createPlane3D, type Plane3D } from './plane-3d';
import { createPlanePanel, type PlaneRoute, type PlaneView } from './plane-panel';
import { overlayRatio } from './device';

type Flight = {
  lat: number;
  lng: number;
  heading?: number;
  callsign?: string;
  icao24?: string;
  speed_knots?: number | null;
  /** Altitude in metres. */
  alt?: number;
  /** The ICAO type code. */
  model?: string;
  registration?: string;
  squawk?: string;
  airline_code?: string;
  aircraft_category?: string;
  grounded?: boolean;
  /** Feet per minute, positive climbing. */
  vertical_rate?: number | null;
  /** When this position was true (ms since epoch). Set here, not by the feed. */
  at?: number;
};
type Feed = Partial<Record<string, Flight[]>> & { total?: number; timestamp?: string };

/** One entry per layer: feed key, icon colour, name, and "draw every Nth aircraft". */
const LAYERS = [
  { id: 'fl-commercial', key: 'commercial_flights', color: '#00e5ff', label: 'Commercial', every: 10 },
  { id: 'fl-private', key: 'private_flights', color: '#ffd700', label: 'General aviation', every: 2 },
  { id: 'fl-jets', key: 'private_jets', color: '#ff9500', label: 'Business jet', every: 2 },
  { id: 'fl-military', key: 'military_flights', color: '#ff0000', label: 'Military', every: 1 },
];

/** The three switches in the data layers panel, and the feed lists each one shows. */
const SWITCHES = [
  { id: 'planes', name: 'Commercial planes', keys: ['commercial_flights'] },
  { id: 'planes-private', name: 'Private planes', keys: ['private_flights', 'private_jets'] },
  { id: 'planes-military', name: 'Military planes', keys: ['military_flights'] },
];

const REFRESH_MS = 60_000;
/** Zoomed in this far, the area in view is also asked for on its own, much more often. */
const NEAR_ZOOM = 8;
const NEAR_MS = 10_000;
/** From this zoom every plane is drawn, so none is missing from an airport. */
const ALL_ZOOM = 10;
const RETRY_MS = 20_000;

/** How often the planes are redrawn while the map is still. While it moves, they redraw with every map frame. */
const IDLE_FRAME_MS = 100;
/** A request that takes longer than this is abandoned and retried. */
const FETCH_TIMEOUT_MS = 75_000;
/** How long a plane takes to ease from where it was drawn to where new data puts it. */
const EASE_MS = 8_000;
/** A plane with no newer data stops after this long. */
const MAX_AGE_S = 600;
/** A correction bigger than this (degrees) is a bad fix or a long absence: don't slide across the map. */
const MAX_EASE_DEG = 3;
/** How close (CSS px) a click must be to a plane to pick it. Fingers get more room. */
const REACH_PX = 14;
const REACH_TOUCH_PX = 24;

type Selection = { id: string; color: string; label: string };

/** What /api/flight-route answers when it knows the flight. */
type RouteAnswer = {
  found: boolean;
  origin: { iata?: string; icao: string; city?: string; name?: string; lat: number; lng: number };
  destination: { iata?: string; icao: string; city?: string; name?: string; lat: number; lng: number };
  totalDistanceKm: number;
  departureTime?: string | null;
  arrivalTime?: string | null;
};
/** The route lookup asks three free services, so it is allowed a little longer than one. */
const ROUTE_TIMEOUT_MS = 12_000;

const idOf = (f: Flight) => f.icao24 || f.callsign || `${f.lat},${f.lng}`;

/** A usable position: both numbers, and a latitude MapLibre will accept. */
const hasPosition = (f: Flight) =>
  Number.isFinite(f.lat) && Number.isFinite(f.lng) && Math.abs(f.lat) <= 90;

/** Stable across refreshes, so the same planes stay drawn when the list changes order. */
function hash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) >>> 0;
  return h;
}

/** Where a plane is `seconds` after its reported position, at its speed and heading. */
function predict(f: Flight, seconds: number): [number, number] {
  const knots = f.speed_knots ?? 0;
  seconds = Math.min(seconds, carryS(f));
  if (!(knots >= 40)) return [f.lng, f.lat];
  const degrees = (knots * 0.514444 * seconds) / 111_195;
  const heading = ((f.heading ?? 0) * Math.PI) / 180;
  const lat = Math.max(-85, Math.min(85, f.lat + degrees * Math.cos(heading)));
  const lng = f.lng + (degrees * Math.sin(heading)) / Math.max(0.05, Math.cos((f.lat * Math.PI) / 180));
  return [lng, lat];
}

function icon(color: string, size = 48): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const points = [
    [0, -0.4], [-0.12, 0.1], [-0.4, 0.2], [-0.4, 0.3], [-0.12, 0.15],
    [0, 0.35], [0.12, 0.15], [0.4, 0.3], [0.4, 0.2], [0.12, 0.1],
  ] as const;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(size / 2 + x * size, size / 2 + y * size);
  ctx.closePath();
  ctx.fill();
  return canvas;
}

/**
 * The commercial airliner: the `airliner` glyph from God's Eye View
 * (src/data/aircraftIconArt.js), Copyright (c) 2026 Bilawal Sidhu, MIT License:
 * https://github.com/bilawalsidhu/gods-eye-view
 * Nose up, centred in a 96-unit box.
 */
const AIRLINER_BODY =
  'M0,-42 C 3.8,-40 4.6,-34 4.6,-26 L 4.6,-14 L 32,4 L 34,6 L 34,10 L 31.4,9.2 L 4.6,2.4 ' +
  'L 4.2,20 L 14,28 L 14,32 L 0,28.6 L -14,32 L -14,28 L -4.2,20 ' +
  'L -4.6,2.4 L -31.4,9.2 L -34,10 L -34,6 L -32,4 L -4.6,-14 L -4.6,-26 C -4.6,-34 -3.8,-40 0,-42 Z';
const AIRLINER_DETAILS =
  'M-15.5,-1.5 l3,7.6 4,-1.4 -1.5,-8.4 Z M15.5,-1.5 l-3,7.6 -4,-1.4 1.5,-8.4 Z ' +
  'M-1.6,33.5 L 1.6,33.5 L 1.6,40 L -1.6,40 Z';

function airliner(): HTMLCanvasElement {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(size / 2, size / 2);
  ctx.scale(size / 100, size / 100);
  const body = new Path2D(AIRLINER_BODY);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  // A soft dark shadow keeps the white plane readable on the Light map.
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 3;
  ctx.fill(body);
  ctx.shadowColor = 'transparent';
  ctx.stroke(body);
  ctx.fill(new Path2D(AIRLINER_DETAILS));
  return canvas;
}

/** The military jet, from a 24-unit SVG, drawn 28 px wide. */
const FIGHTER =
  'M12 1.2L14.2 6.5L14.8 8.8L21.5 13.5L20.5 16.2L14.5 15.8L15.8 20.5L13.2 21.8L12 19.2' +
  'L10.8 21.8L8.2 20.5L9.5 15.8L3.5 16.2L2.5 13.5L9.2 8.8L9.8 6.5L12 1.2Z';

function fighter(): HTMLCanvasElement {
  const size = 56;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = '#f97316';
  ctx.fill(new Path2D(FIGHTER));
  return canvas;
}

/** Four glowing cyan corners, drawn around each commercial and military plane. */
function corners(): HTMLCanvasElement {
  const size = 96;
  const a = 14, b = size - a, arm = 17;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const path = new Path2D(
    `M${a},${a + arm} V${a} H${a + arm} M${b - arm},${a} H${b} V${a + arm} ` +
    `M${b},${b - arm} V${b} H${b - arm} M${a + arm},${b} H${a} V${b - arm}`,
  );
  ctx.strokeStyle = '#5fe8ff';
  ctx.shadowColor = '#00d4ff';
  ctx.shadowBlur = 10;
  ctx.lineWidth = 2.6;
  ctx.stroke(path);
  ctx.shadowBlur = 4;
  ctx.stroke(path);
  return canvas;
}

/** Drawn width in CSS px at full size, for layers with their own artwork. */
const ART_PX: Partial<Record<string, number>> = { 'fl-commercial': 32, 'fl-military': 28 };

/** Icon scale for a zoom level: small on the whole globe, full size from zoom 10. */
function scaleAt(zoom: number, far: number, mid: number): number {
  if (zoom <= 1) return far;
  if (zoom <= 5) return far + ((mid - far) * (zoom - 1)) / 4;
  if (zoom <= 10) return mid + ((1 - mid) * (zoom - 5)) / 5;
  return 1;
}

/** Layers with their own artwork and the four corners around it. */
const ART: Partial<Record<string, () => HTMLCanvasElement>> = {
  'fl-commercial': airliner,
  'fl-military': fighter,
};

export function addPlanes(map: MapLibreMap): Plane3D {
  /** The feed lists switched off. Everything is on to start with. */
  const hidden = new Set<string>();
  const anyOn = () => SWITCHES.some(s => !hidden.has(s.keys[0]!));
  let feed: Feed = {};
  let timer = 0;
  let loading = false;
  let warned = false;
  /** Per plane: how far the drawing was from the new data when it arrived. Fades to zero. */
  let offsets = new Map<string, [number, number]>();
  let easeStart = 0;
  /** Every plane in the feed by id, so the open panel finds its plane without a search. */
  let index = new Map<string, { f: Flight; key: string }>();
  let selected: Selection | null = null;
  let tracking = false;
  let lastView: PlaneView | null = null;
  let panelTimer = 0;
  let watchingCamera = false;
  /** The chosen plane's route: null with no callsign to ask about, until the answer arrives. */
  let route: 'loading' | 'none' | null = null;
  let routeAnswer: RouteAnswer | null = null;

  const panel = createPlanePanel({
    close: () => deselect(),
    track: on => {
      tracking = on;
      // Tracking keeps the map's view; the 3D view takes the camera. Only one at a time.
      if (on && view3d.isOn()) leave3D();
    },
    view3d: on => (on ? enter3D() : view3d.exit()),
  });
  const view3d = createPlane3D(map, { onExit: () => panel.setView3d(false) });

  const stateOf = (v: PlaneView) => ({
    lng: v.lng,
    lat: v.lat,
    altM: v.onGround ? 0 : (v.altFt ?? 0) * 0.3048,
    headingDeg: v.heading ?? 0,
    speedKt: v.speedKt,
    onGround: v.onGround,
    typeCode: v.type,
    helicopter: v.category === 'Helicopter',
  });

  function enter3D(): void {
    const v = view();
    if (!v || v.lost) {
      panel.setView3d(false);
      return;
    }
    tracking = false;
    panel.setTrack(false);
    window.dispatchEvent(new Event('stop-spin'));
    view3d.enter(stateOf(v));
  }

  function leave3D(): void {
    view3d.exit();
    panel.setView3d(false);
  }

  const age = (f: Flight, now: number) => Math.min(MAX_AGE_S, Math.max(0, (now - (f.at ?? now)) / 1000));
  function easeLeft(now: number): number {
    const t = Math.min(1, Math.max(0, (now - easeStart) / EASE_MS));
    return 1 - t * t * (3 - 2 * t);
  }
  function position(f: Flight, now: number): [number, number] {
    const [lng, lat] = predict(f, age(f, now));
    const o = offsets.get(idOf(f));
    if (!o) return [lng, lat];
    const k = easeLeft(now);
    return [lng + o[0] * k, lat + o[1] * k];
  }

  /** Also takes the partial answer for the area in view: planes it leaves out are kept. */
  function accept(data: Feed): void {
    const now = Date.now();
    const drawn = new Map<string, [number, number]>();
    for (const { key } of LAYERS) {
      for (const f of feed[key] ?? []) drawn.set(idOf(f), position(f, now));
    }
    // Never later than now: a device clock behind the server would freeze the planes.
    const at = Math.min(now, Date.parse(data.timestamp ?? '') || now);
    const known = new Map<string, number>();
    for (const { key } of LAYERS) for (const f of feed[key] ?? []) if (typeof f.speed_knots === 'number') known.set(idOf(f), f.speed_knots);
    const next: Feed = {};
    // The worldwide answer may be older than what the area in view has already given.
    const current = new Map<string, Flight>();
    for (const { key } of LAYERS) for (const f of feed[key] ?? []) current.set(idOf(f), f);
    const seen = new Set<string>();
    for (const { key } of LAYERS) {
      const fresh = Array.isArray(data[key]) ? data[key]! : [];
      next[key] = fresh.filter(hasPosition).map(f => {
        seen.add(idOf(f));
        const have = current.get(idOf(f));
        if (have && (have.at ?? 0) > at) return have;
        return { ...f, at, speed_knots: f.speed_knots ?? known.get(idOf(f)) };
      });
    }
    for (const { key } of LAYERS) {
      const kept = (feed[key] ?? []).filter(f => !seen.has(idOf(f)) && now - (f.at ?? 0) < keepMs(f));
      next[key]!.push(...kept);
    }
    feed = next;
    index = new Map();
    for (const { key } of LAYERS) for (const f of feed[key] ?? []) index.set(idOf(f), { f, key });
    offsets = new Map();
    easeStart = now;
    for (const { key } of LAYERS) {
      for (const f of feed[key] ?? []) {
        const was = drawn.get(idOf(f));
        if (!was) continue;
        const [lng, lat] = predict(f, age(f, now));
        let dLng = was[0] - lng;
        dLng -= 360 * Math.round(dLng / 360);
        const dLat = was[1] - lat;
        if (Math.hypot(dLng, dLat) < MAX_EASE_DEG) offsets.set(idOf(f), [dLng, dLat]);
      }
    }
    draw();
  }

  const canvas = document.createElement('canvas');
  canvas.id = 'planes-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  map.getCanvasContainer().append(canvas);
  const ctx = canvas.getContext('2d')!;

  const art = new Map(LAYERS.map(({ id, color }) => [id, (ART[id] ?? (() => icon(color)))()]));
  const box = corners();
  /** Each plane's silhouette, for the shadow it leaves behind as it lifts off. */
  const shade = new Map([...art].map(([id, image]) => {
    const c = document.createElement('canvas');
    c.width = c.height = image.width;
    const g = c.getContext('2d')!;
    g.drawImage(image, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    return [id, c];
  }));
  /** How far off the ground each plane is drawn, eased toward what its data says. */
  const lifts = new Map<string, { v: number; t: number }>();
  function lift(f: Flight, now: number): number {
    const id = idOf(f), to = liftOf(f), was = lifts.get(id);
    const v = was ? stepLift(was.v, to, (now - was.t) / 1000) : to;
    lifts.set(id, { v, t: now });
    return v;
  }
  let drawnAt = 0;

  /** The cosine of the angle between a place and the middle of the map: 1 there, below 0 round the back. */
  function facing(lng: number, lat: number, c: { lng: number; lat: number }): number {
    const r = Math.PI / 180;
    return Math.sin(lat * r) * Math.sin(c.lat * r) + Math.cos(lat * r) * Math.cos(c.lat * r) * Math.cos((lng - c.lng) * r);
  }

  /**
   * Whether a point the map projected to the screen really is on the side of the
   * globe we see. On the far side, the screen point belongs to somewhere else.
   */
  function onFront(lng: number, lat: number, p: ReturnType<MapLibreMap['project']>): boolean {
    // Zoomed out and well inside the facing side: no need for the costly check below.
    if (map.getZoom() < 5 && map.getPitch() <= 30 && facing(lng, lat, map.getCenter()) > 0.75) return true;
    const front = map.unproject(p);
    let dLng = front.lng - lng;
    dLng -= 360 * Math.round(dLng / 360);
    return !(Math.abs(front.lat - lat) > 0.5 || Math.abs(dLng) * Math.cos((lat * Math.PI) / 180) > 0.5);
  }

  /**
   * Draws every plane. It runs inside the map's own render event, so it must
   * never throw: an error there would stop the map from drawing the next
   * frame, and the planes (and the globe) would freeze.
   */
  function draw(): void {
    drawnAt = performance.now();
    try {
      paint();
    } catch (e) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      if (!warned) {
        warned = true;
        console.warn('[planes] could not draw a frame', e);
      }
    }
  }

  function paint(): void {
    const ratio = overlayRatio();
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!anyOn()) return;
    // In the 3D view only the chosen plane is shown, as the model: no flat icons, not even its own.
    if (view3d.isOn()) return;

    const now = Date.now();
    const zoom = map.getZoom();
    const centre = map.getCenter();
    const globe = map.getProjection?.()?.type !== 'mercator';
    for (const { id, key, every } of LAYERS) {
      if (hidden.has(key)) continue;
      const image = art.get(id)!;
      const framed = id in ART;
      const scale = framed ? scaleAt(zoom, 0.42, 0.75) : scaleAt(zoom, 0.4, 0.7);
      const airPx = (ART_PX[id] ?? 24) * scale;
      for (const f of feed[key] ?? []) {
        if (zoom < ALL_ZOOM && hash(idOf(f)) % every !== 0) continue;
        const [lng, lat] = position(f, now);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        // Far round the back of the globe: not worth projecting.
        if (globe && facing(lng, lat, centre) < -0.25) continue;
        const p = map.project([lng, lat]);
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        if (p.x < -40 || p.y < -40 || p.x > width + 40 || p.y > height + 40) continue;
        if (!onFront(lng, lat, p)) continue;

        ctx.setTransform(ratio, 0, 0, ratio, p.x * ratio, p.y * ratio);
        const up = lift(f, now);
        const low = groundPx(zoom, lat, airPx);
        const size = low + (airPx - low) * up;
        // The corner frame belongs to planes in the air: around a parked one it would cover the apron.
        if (framed && up > 0) {
          ctx.globalAlpha = up * Math.min(1, 0.6 + (0.4 * Math.max(0, zoom - 1)) / 3);
          const b = 48 * scale;
          ctx.drawImage(box, -b / 2, -b / 2, b, b);
        }
        // The heading as it looks on screen, which on a globe is not the compass angle.
        const h = ((f.heading ?? 0) * Math.PI) / 180;
        const ahead = map.project([
          lng + (0.01 * Math.sin(h)) / Math.max(0.05, Math.cos((lat * Math.PI) / 180)),
          lat + 0.01 * Math.cos(h),
        ]);
        const turn = Math.atan2(ahead.x - p.x, p.y - ahead.y);
        // Between ground and air the shadow draws away from the plane (takeoff) or closes in (landing).
        if (up > 0 && up < 1) {
          ctx.save();
          ctx.translate(14 * up, 18 * up);
          ctx.rotate(turn);
          ctx.globalAlpha = 0.45 * (1 - up);
          ctx.drawImage(shade.get(id)!, -low / 2, -low / 2, low, low);
          ctx.restore();
        }
        ctx.rotate(turn);
        ctx.globalAlpha = framed ? 1 : 0.85;
        ctx.drawImage(image, -size / 2, -size / 2, size, size);
      }
    }

    // The chosen plane gets a ring in its own colour and four ticks, on top of the rest.
    const sel = selected;
    const hit = sel ? index.get(sel.id) : undefined;
    if (sel && hit) {
      const [lng, lat] = position(hit.f, now);
      const p = map.project([lng, lat]);
      if (Number.isFinite(p.x) && Number.isFinite(p.y) && onFront(lng, lat, p)) {
        const r = 22;
        ctx.setTransform(ratio, 0, 0, ratio, p.x * ratio, p.y * ratio);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = sel.color;
        ctx.lineWidth = 1.6;
        ctx.shadowColor = sel.color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
        for (let i = 0; i < 4; i++) {
          ctx.rotate(Math.PI / 2);
          ctx.beginPath();
          ctx.moveTo(0, -r - 3);
          ctx.lineTo(0, -r - 9);
          ctx.stroke();
        }
        ctx.shadowColor = 'transparent';
        const phase = phaseOf(hit.f);
        if (phase !== 'cruise') {
          const word = phase === 'ground' ? 'On ground' : phase === 'takeoff' ? 'Taking off' : 'Landing';
          ctx.setTransform(ratio, 0, 0, ratio, p.x * ratio, p.y * ratio);
          ctx.font = "600 11px 'Inter', sans-serif";
          ctx.textAlign = 'center';
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
          ctx.strokeText(word, 0, r + 22);
          ctx.fillStyle = '#fff';
          ctx.fillText(word, 0, r + 22);
        }
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  /** The plane nearest a screen point, within reach, among those that are drawn. */
  function pick(point: { x: number; y: number }): { f: Flight; key: string } | null {
    // Nothing is drawn in the 3D view, so there is nothing to pick.
    if (!anyOn() || view3d.isOn()) return null;
    const now = Date.now();
    let best: { f: Flight; key: string } | null = null;
    let bestDistance = window.matchMedia('(pointer: coarse)').matches ? REACH_TOUCH_PX : REACH_PX;
    for (const { key, every } of LAYERS) {
      if (hidden.has(key)) continue;
      for (const f of feed[key] ?? []) {
        if (map.getZoom() < ALL_ZOOM && hash(idOf(f)) % every !== 0) continue;
        const [lng, lat] = position(f, now);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        const p = map.project([lng, lat]);
        const d = Math.hypot(p.x - point.x, p.y - point.y);
        if (!(d < bestDistance) || !onFront(lng, lat, p)) continue;
        best = { f, key };
        bestDistance = d;
      }
    }
    return best;
  }

  /** What the panel shows for the chosen plane, as of now. */
  function view(): PlaneView | null {
    if (!selected) return null;
    const hit = index.get(selected.id);
    if (!hit) return lastView && { ...lastView, lost: true };
    const { f } = hit;
    const now = Date.now();
    const [lng, lat] = position(f, now);
    const hex = f.icao24 ?? '';
    lastView = {
      callsign: f.callsign && f.callsign.toLowerCase() !== hex.toLowerCase() ? f.callsign : '',
      registration: f.registration && f.registration !== 'N/A' ? f.registration : '',
      type: f.model && f.model !== 'Unknown' ? f.model : '',
      category: f.aircraft_category === 'heli' ? 'Helicopter' : selected.label,
      color: selected.color,
      airline: f.airline_code ?? '',
      icao24: hex,
      squawk: f.squawk ?? '',
      altFt: typeof f.alt === 'number' ? f.alt / 0.3048 : null,
      onGround: !!f.grounded,
      speedKt: typeof f.speed_knots === 'number' ? f.speed_knots : null,
      heading: typeof f.heading === 'number' ? f.heading : null,
      lat,
      lng,
      ageS: age(f, now),
      lost: false,
      route: routeAnswer ? routeFor(routeAnswer, lat, lng) : route,
    };
    return lastView;
  }

  /** The camera panel and this one share a corner: only one is open at a time. */
  function closeCamera(): void {
    document.querySelector<HTMLButtonElement>('#cam:not([hidden]) [data-act="close"]')?.click();
  }
  function watchCamera(): void {
    const cam = document.getElementById('cam');
    if (watchingCamera || !cam) return;
    watchingCamera = true;
    new MutationObserver(() => {
      if (!cam.hidden) deselect();
    }).observe(cam, { attributes: true, attributeFilter: ['hidden'] });
  }

  const airport = (a: RouteAnswer['origin']) => ({ code: a.iata || a.icao, city: a.city ?? '', name: a.name ?? '' });
  const ms = (t?: string | null) => {
    const n = t ? Date.parse(t) : NaN;
    return Number.isFinite(n) ? n : null;
  };

  /** The route as the panel draws it. How far along the plane is follows it as it moves. */
  function routeFor(r: RouteAnswer, lat: number, lng: number): PlaneRoute {
    const total = haversineKm(r.origin.lat, r.origin.lng, r.destination.lat, r.destination.lng);
    const done = haversineKm(r.origin.lat, r.origin.lng, lat, lng);
    return {
      from: airport(r.origin),
      to: airport(r.destination),
      progress: total > 0 ? Math.min(1, Math.max(0, done / total)) : 0,
      km: r.totalDistanceKm,
      departure: ms(r.departureTime),
      arrival: ms(r.arrivalTime),
    };
  }

  /** Ask where the chosen plane is going. A late answer for a plane no longer chosen is dropped. */
  function loadRoute(f: Flight): void {
    routeAnswer = null;
    const hex = f.icao24 ?? '';
    const callsign = f.callsign && f.callsign.toLowerCase() !== hex.toLowerCase() ? f.callsign.trim() : '';
    if (!callsign) {
      route = null;
      return;
    }
    route = 'loading';
    const id = idOf(f);
    const [lng, lat] = position(f, Date.now());
    const q = new URLSearchParams({
      callsign,
      icao24: hex,
      lat: String(lat),
      lng: String(lng),
      speed: String(f.speed_knots ?? 0),
    });
    fetch(`/api/flight-route?${q}`, { signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS) })
      .then(r => (r.ok ? (r.json() as Promise<RouteAnswer>) : null))
      .then(d => {
        if (selected?.id !== id) return;
        if (d?.found && d.origin && d.destination) routeAnswer = d;
        else route = 'none';
      })
      .catch(() => {
        if (selected?.id === id) route = 'none';
      });
  }

  function select(hit: { f: Flight; key: string }): void {
    const layer = LAYERS.find(l => l.key === hit.key)!;
    view3d.exit();
    selected = { id: idOf(hit.f), color: layer.color, label: layer.label };
    tracking = false;
    lastView = null;
    closeCamera();
    watchCamera();
    loadRoute(hit.f);
    const v = view();
    if (!v) return;
    panel.open(v);
    window.clearInterval(panelTimer);
    panelTimer = window.setInterval(() => {
      const next = view();
      if (!next) return;
      panel.update(next);
      if (view3d.isOn() && !next.lost) view3d.publish(stateOf(next));
    }, 1000);
    // Bring it to the middle without zooming in on a whole-globe view.
    window.dispatchEvent(new Event('stop-spin'));
    map.easeTo({ center: [v.lng, v.lat], zoom: Math.max(map.getZoom(), 4), duration: 900 });
    draw();
  }

  function deselect(): void {
    if (!selected) return;
    view3d.exit();
    selected = null;
    tracking = false;
    lastView = null;
    route = null;
    routeAnswer = null;
    window.clearInterval(panelTimer);
    panel.hide();
    draw();
  }

  map.on('click', e => {
    const hit = pick(e.point);
    if (hit) select(hit);
    else if (selected && !view3d.isOn()) deselect();
  });

  // Dragging the map ends tracking: the person has taken the wheel.
  map.on('dragstart', () => {
    if (!tracking) return;
    tracking = false;
    panel.setTrack(false);
  });

  // A pointer over a plane says it can be clicked.
  let hoverAt = 0;
  let hovering = false;
  map.on('mousemove', e => {
    const t = performance.now();
    if (t - hoverAt < 60) return;
    hoverAt = t;
    if (pick(e.point)) {
      map.getCanvas().style.cursor = 'pointer';
      hovering = true;
    } else if (hovering) {
      map.getCanvas().style.cursor = '';
      hovering = false;
    }
  });

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && selected && !document.fullscreenElement) deselect();
  });

  // While the map moves or zooms, draw in the same frame as the map.
  map.on('render', draw);
  // While it is still, keep the planes gliding.
  function animate(t: number): void {
    if (tracking && selected && !document.hidden) {
      const hit = index.get(selected.id);
      if (hit) {
        const [lng, lat] = position(hit.f, Date.now());
        if (Number.isFinite(lng) && Number.isFinite(lat)) map.jumpTo({ center: [lng, lat] });
      }
    }
    if (anyOn() && !document.hidden && t - drawnAt >= IDLE_FRAME_MS) draw();
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    if (!anyOn() || loading || document.hidden) return;
    loading = true;
    let delay = RETRY_MS;
    try {
      const res = await fetch('/api/flights', { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) {
        const data = (await res.json()) as Feed;
        if (data.total) {
          accept(data);
          delay = REFRESH_MS;
        }
      }
    } catch (e) {
      console.warn('[planes]', e);
    } finally {
      loading = false;
    }
    // Always schedule the next refresh, so one bad answer can never end the updates.
    if (anyOn() && !document.hidden) timer = window.setTimeout(() => void load(), delay);
  }

  /** The airport or city in view, refreshed far more often than the whole world. */
  let nearBusy = false;
  async function loadNear(): Promise<void> {
    if (nearBusy || !anyOn() || document.hidden || map.getZoom() < NEAR_ZOOM) return;
    nearBusy = true;
    try {
      const { lat, lng } = map.getCenter().wrap();
      // Rounded to a quarter degree, so viewers of one place share a cached answer.
      const q = (n: number) => (Math.round(n * 4) / 4).toFixed(2);
      const res = await fetch(`/api/flights?lat=${q(lat)}&lon=${q(lng)}`, { signal: AbortSignal.timeout(NEAR_MS) });
      if (res.ok) {
        const data = (await res.json()) as Feed;
        if (data.total) accept(data);
      }
    } catch (e) {
      console.warn('[planes] area refresh', e);
    } finally {
      nearBusy = false;
    }
  }
  window.setInterval(() => void loadNear(), NEAR_MS);
  map.on('moveend', () => {
    if (!tracking) void loadNear();
  });

  for (const { id, name, keys } of SWITCHES) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.textContent = name;
    button.setAttribute('aria-pressed', 'true');
    button.addEventListener('click', () => {
      const show = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(show));
      for (const key of keys) {
        if (show) hidden.delete(key);
        else hidden.add(key);
      }
      // A plane that has just been switched off is let go.
      const chosen = selected && index.get(selected.id);
      if (chosen && hidden.has(chosen.key)) deselect();
      draw();
      if (show) void load();
    });
    document.body.append(button);
  }

  // An escort mission takes over the 3D view: let go of any plane it is following first.
  window.addEventListener('mission-start', () => {
    if (selected) deselect();
    else if (view3d.isOn()) view3d.exit();
  });

  document.addEventListener('visibilitychange', () => void load());
  void load();
  // The escort mission flies in the same 3D view.
  return view3d;
}
