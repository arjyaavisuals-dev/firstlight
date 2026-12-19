// The 3D view of the chosen plane: the map's camera flies behind and above it while a 3D model
// of the plane is drawn at its real position. Ported from Aegis Martin (src/lib/aircraft-follow.ts,
// MIT License), chase view only.
//
// planes.ts publishes where the plane is once a second; every frame this carries that on at the
// plane's own speed, moves the camera to match and tells the layer where to draw the model.
//
// While the view is open:
//  - the map switches from globe to mercator, because the model is placed with the mercator
//    matrix and only there does it sit exactly where the camera expects (it is put back on exit);
//  - the map may tilt up to 85°;
//  - the sky above the horizon is blue (the map's own sky is put back on exit);
//  - the view is free: dragging turns the camera round the plane, scrolling or pinching moves it
//    closer or further, and the arrow keys turn it in steps. The map's own pan and zoom are off,
//    so the plane stays in the middle; the 3D view button or Esc leaves.
import type { Map as MapLibreMap, SkySpecification } from 'maplibre-gl';
import {
  blendPlans, chasePlan, clampLookPitch, easeLook, lookKeyStep, LOOK_REST, MAX_PITCH_DEG, MODEL_SCALE,
  stepLook, wrapLookYaw,
  type CameraPlan, type Look, type Plane3DState, type Pose,
} from './plane-3d-camera';
import { createFollower } from './plane-3d-flight';
import { createPlaneLayer } from './plane-3d-layer';
import { lookForElevation, sunPosition, type SunLook } from './sun';
import { entryFor, loadManifest, PLACEHOLDER_LENGTH_M, type Manifest } from './plane-3d-models';

const LAYER_ID = 'plane-3d';
const FLY_IN_MS = 1400;
/** The map's own tilt when it is at rest (see main.ts). */
const REST_PITCH = 20;
const REST_EASE_MS = 800;

/** Degrees the camera turns per pixel of drag. */
const DRAG_YAW_PER_PX = 0.4;
const DRAG_PITCH_PER_PX = 0.3;
/** How far the camera may be moved in and out, as a share of its usual distance. */
const MIN_DISTANCE = 0.3;
const MAX_DISTANCE = 6;
/** Distance change per pixel of wheel travel (exponential, so it feels the same at every distance). */
const WHEEL_RATE = 0.0015;

// The drawn plane's motion lives in plane-3d-flight.ts: it flies on its own and is only steered
// toward each published position, so the view never jolts when the data does.
/** The longest step of time one frame is allowed to take, so a stalled tab does not leap. */
const MAX_STEP_S = 0.1;

/** The sky seen above the horizon in the 3D view: deep blue overhead, pale blue toward the horizon. */
const PLANE_SKY: SkySpecification = {
  'sky-color': '#2f7fe8',
  'horizon-color': '#bfe0ff',
  'fog-color': '#dcefff',
  'sky-horizon-blend': 0.6,
  'horizon-fog-blend': 0.5,
  // Some haze over the far ground, so the land fades into the sky as it does from a plane.
  'fog-ground-blend': 0.75,
  'atmosphere-blend': 1,
};

/** The satellite look is dimmed for the globe; under a plane it is drawn at full brightness. */
const IMAGERY_PLANE = { 'raster-opacity': 1, 'raster-saturation': 0.12, 'raster-contrast': 0.08, 'raster-brightness-max': 1 } as const;
/** The imagery at full strength by day and dimmed after dark. */
const imageryFor = (look: SunLook) => ({
  ...IMAGERY_PLANE,
  'raster-brightness-max': look.imagery,
  // After dark the ground loses its colour, as it does in moonlight.
  'raster-saturation': IMAGERY_PLANE['raster-saturation'] - (1 - look.imagery) * 0.75,
  'raster-contrast': IMAGERY_PLANE['raster-contrast'] + (1 - look.imagery) * 0.15,
});
const IMAGERY_REST = { 'raster-opacity': 0.85, 'raster-saturation': 0, 'raster-contrast': 0, 'raster-brightness-max': 1 } as const;

/** Show the Earth's imagery at full strength, or put it back, wherever the look has an imagery layer. */
function setImagery(map: MapLibreMap, values: Record<string, number>): void {
  try {
    if (!map.getLayer('imagery')) return;
    for (const [name, value] of Object.entries(values)) map.setPaintProperty('imagery', name, value);
  } catch {
    /* the style is being replaced */
  }
}

/** The sky for the light of the hour: blue by day, orange at sunset, dark at night. */
const skyFor = (look: SunLook): SkySpecification => ({
  ...PLANE_SKY,
  'sky-color': look.sky,
  'horizon-color': look.horizon,
  'fog-color': look.fog,
});

/** How often the sun is looked up again, ms. It moves a quarter of a degree a minute. */
const SUN_EVERY_MS = 5000;

/** NASA's Black Marble: the Earth's city lights at night, drawn over the imagery once the sun is down. */
const NIGHT_SOURCE = 'night-lights';
const NIGHT_TILES = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png';

const NIGHT_ROADS = 'night-roads';
const NIGHT_ROADS_URL = 'https://tiles.openfreemap.org/planet';
const MAJOR = ['motorway', 'trunk', 'primary'];
const MINOR = ['secondary', 'tertiary', 'minor', 'service'];
type NightLayer = { id: string; type: 'line' | 'fill'; source: string; 'source-layer': string; minzoom: number; filter?: unknown; paint: Record<string, unknown>; layout?: Record<string, unknown>; strength: number };
const lineWidth = (a: number, b: number, c: number) => ['interpolate', ['exponential', 1.5], ['zoom'], 6, a, 12, b, 17, c];
// Drawn bottom to top: a soft glow, the land that is built up, then the roads themselves.
const NIGHT_VECTOR_LAYERS: NightLayer[] = [
  {
    id: 'night-built', type: 'fill', source: NIGHT_ROADS, 'source-layer': 'landuse', minzoom: 7, strength: 0.28,
    filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'retail', 'industrial']]],
    paint: { 'fill-color': '#ff9a3c' },
  },
  {
    // A wide soft halo along the edge of built-up land: from high up a town reads as a glowing patch, not a few lines.
    id: 'night-city-glow', type: 'line', source: NIGHT_ROADS, 'source-layer': 'landuse', minzoom: 6, strength: 0.5,
    filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'retail', 'industrial']]],
    layout: { 'line-join': 'round' },
    paint: { 'line-color': '#ff7a1f', 'line-width': lineWidth(10, 26, 90), 'line-blur': lineWidth(12, 30, 90) },
  },
  {
    // Lit windows: faint, and only close enough to tell buildings apart.
    id: 'night-windows', type: 'fill', source: NIGHT_ROADS, 'source-layer': 'building', minzoom: 14, strength: 0.16,
    paint: { 'fill-color': '#ffd27a' },
  },
  {
    id: 'night-glow', type: 'line', source: NIGHT_ROADS, 'source-layer': 'transportation', minzoom: 6, strength: 0.4,
    filter: ['in', ['get', 'class'], ['literal', [...MAJOR, ...MINOR]]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ff8a2a', 'line-width': lineWidth(2, 7, 28), 'line-blur': lineWidth(2, 6, 22) },
  },
  {
    id: 'night-roads-major', type: 'line', source: NIGHT_ROADS, 'source-layer': 'transportation', minzoom: 5, strength: 1,
    filter: ['in', ['get', 'class'], ['literal', MAJOR]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffd9a0', 'line-width': lineWidth(0.5, 1.4, 5) },
  },
  {
    id: 'night-roads-minor', type: 'line', source: NIGHT_ROADS, 'source-layer': 'transportation', minzoom: 10, strength: 0.85,
    filter: ['in', ['get', 'class'], ['literal', MINOR]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffc98a', 'line-width': lineWidth(0.3, 0.8, 3) },
  },
  {
    // Street lamps: a dotted line of small bright points along the streets, white LED over the orange sodium glow.
    id: 'night-lamps', type: 'line', source: NIGHT_ROADS, 'source-layer': 'transportation', minzoom: 14, strength: 1,
    filter: ['in', ['get', 'class'], ['literal', [...MAJOR, 'secondary', 'tertiary', 'minor']]],
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#fff4d6', 'line-width': 2.6, 'line-dasharray': [0.01, 5] },
  },
];

/** How much of the night picture shows for a sun at this elevation: none by day, nearly all in the dark. */
const nightShare = (el: number) => Math.min(0.95, Math.max(0, (-1 - el) / 11));

/** A sky that draws nothing: used to take the blue sky away when the style had none of its own. */
const NO_SKY: SkySpecification = {
  'sky-color': 'rgba(0,0,0,0)',
  'horizon-color': 'rgba(0,0,0,0)',
  'fog-color': 'rgba(0,0,0,0)',
  'atmosphere-blend': 0,
};

/** The map's own ways of moving, all turned off while the view is free. */
const HANDLERS = ['dragPan', 'dragRotate', 'scrollZoom', 'touchZoomRotate', 'touchPitch', 'doubleClickZoom', 'boxZoom'] as const;
type HandlerName = (typeof HANDLERS)[number];

let flat = false;
/** Whether the 3D view has the map flat (mercator) right now: main.ts asks before it makes the map a globe again. */
export const plane3DIsFlat = (): boolean => flat;

const smoothstep = (t: number) => t * t * (3 - 2 * t);
const clampDistance = (d: number) => Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, d));

export type Plane3D = {
  /** Open the view on the plane described by `state`. */
  enter(state: Omit<Plane3DState, 'receivedAt'>): void;
  /** Close it, putting the map back as it was. */
  exit(): void;
  isOn(): boolean;
  /** Where the plane is now; called every second while it is chosen. */
  publish(state: Omit<Plane3DState, 'receivedAt'>): void;
};

export function createPlane3D(map: MapLibreMap, hooks: { onExit: () => void }): Plane3D {
  const layer = createPlaneLayer(LAYER_ID);
  let on = false;
  let state: Plane3DState | null = null;
  let manifest: Manifest | null = null;
  let raf = 0;
  let entry: { at: number; from: CameraPlan } | null = null;
  const follower = createFollower();
  let shown: Pose | null = null;
  let lastFrame = 0;
  let lastSun = 0;
  let nightOpacity = 0;
  let sunLook: SunLook | null = null;
  let lookTarget: Look = LOOK_REST;
  let shownLook: Look = LOOK_REST;
  /** How far the camera is from the plane, as a multiple of its usual distance. */
  let distance = 1;
  let before: {
    projection: 'globe' | 'mercator';
    maxPitch: number;
    keyboard: boolean;
    sky: SkySpecification | undefined;
    handlers: Partial<Record<HandlerName, boolean>>;
    touchAction: string;
    cursor: string;
  } | null = null;

  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  const readCamera = (): CameraPlan => {
    const c = map.getCenter();
    return { center: { lng: c.lng, lat: c.lat }, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  };

  /** City lights at night. Far away: NASA's picture. Close up: roads and built-up land from OpenStreetMap, drawn as warm light, so they stay sharp at every zoom. */
  const addNight = () => {
    try {
      if (!map.getSource(NIGHT_SOURCE)) {
        map.addSource(NIGHT_SOURCE, {
          type: 'raster',
          tiles: [NIGHT_TILES],
          tileSize: 256,
          maxzoom: 8,
          attribution: 'Night lights &copy; NASA Black Marble / GIBS',
        });
      }
      if (!map.getSource(NIGHT_ROADS)) map.addSource(NIGHT_ROADS, { type: 'vector', url: NIGHT_ROADS_URL, attribution: '&copy; OpenStreetMap contributors, OpenFreeMap' });
      const before = map.getLayer(LAYER_ID) ? LAYER_ID : undefined;
      if (!map.getLayer(NIGHT_SOURCE)) {
        map.addLayer({ id: NIGHT_SOURCE, type: 'raster', source: NIGHT_SOURCE, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 } }, before);
      }
      for (const def of NIGHT_VECTOR_LAYERS) {
        if (!map.getLayer(def.id)) map.addLayer(def as unknown as Parameters<MapLibreMap['addLayer']>[0], before);
      }
      paintNight();
    } catch {
      /* the style is being replaced */
    }
  };

  /** Set how strongly the night shows, on every night layer. */
  const paintNight = () => {
    try {
      if (map.getLayer(NIGHT_SOURCE)) {
        map.setPaintProperty(NIGHT_SOURCE, 'raster-opacity', ['interpolate', ['linear'], ['zoom'], 5.5, nightOpacity, 8.5, 0]);
      }
      for (const def of NIGHT_VECTOR_LAYERS) {
        if (map.getLayer(def.id)) map.setPaintProperty(def.id, def.type === 'fill' ? 'fill-opacity' : 'line-opacity', nightOpacity * def.strength);
      }
    } catch {
      /* the style is being replaced */
    }
  };

  const removeNight = () => {
    try {
      for (const def of NIGHT_VECTOR_LAYERS) if (map.getLayer(def.id)) map.removeLayer(def.id);
      if (map.getLayer(NIGHT_SOURCE)) map.removeLayer(NIGHT_SOURCE);
      for (const id of [NIGHT_SOURCE, NIGHT_ROADS]) if (map.getSource(id)) map.removeSource(id);
    } catch {
      /* the style is being replaced */
    }
  };

  const addLayer = () => {
    if (!map.getLayer(LAYER_ID)) map.addLayer(layer as unknown as Parameters<MapLibreMap['addLayer']>[0]);
  };

  /** Light the sky, the ground and the model for the sun where the plane is now. */
  const applySun = (lng: number, lat: number) => {
    const pos = sunPosition(new Date(), lat, lng);
    sunLook = lookForElevation(pos.elevationDeg);
    try {
      map.setSky(skyFor(sunLook));
    } catch {
      /* the style is being replaced */
    }
    setImagery(map, imageryFor(sunLook));
    nightOpacity = nightShare(pos.elevationDeg);
    addNight();
    paintNight();
    layer.setSun({ azimuthDeg: pos.azimuthDeg, elevationDeg: pos.elevationDeg, color: sunLook.light, power: sunLook.sunPower, ambient: sunLook.ambient });
  };

  const frame = (now: number) => {
    raf = 0;
    if (!on || !state) return;
    // However a frame goes, the next one is always asked for: one bad frame must not freeze the plane.
    try {
      const dt = lastFrame ? Math.min(MAX_STEP_S, Math.max(0, (now - lastFrame) / 1000)) : 0;
      lastFrame = now;
      const still = reducedMotion();
      shown = follower.step(now) ?? shown;
      shownLook = easeLook(shownLook, lookTarget, dt * 1000, still);
      if (shown) {
        if (now - lastSun > SUN_EVERY_MS) {
          lastSun = now;
          applySun(shown.lng, shown.lat);
        }
        // A tilt near the horizon needs more than the map's usual limit.
        if (map.getMaxPitch() < MAX_PITCH_DEG) map.setMaxPitch(MAX_PITCH_DEG);
        const height = map.getCanvas().clientHeight || 800;
        const model = manifest ? entryFor(manifest, state.typeCode, state.helicopter) : null;
        // The camera keeps a number of model lengths back, so scaling the length moves it in or out.
        const plan = chasePlan(shown, (model?.lengthM ?? PLACEHOLDER_LENGTH_M) * MODEL_SCALE * distance, height, shownLook);

        const t = entry && !still ? Math.min(1, (now - entry.at) / FLY_IN_MS) : 1;
        const cam = entry && t < 1 ? blendPlans(entry.from, plan, smoothstep(t)) : plan;
        map.jumpTo({ center: [cam.center.lng, cam.center.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch });

        // Until the manifest is read nothing is drawn, so the plane never changes shape.
        layer.setModel(model, manifest !== null);
        layer.setPose(shown);
      }
    } catch (err) {
      console.error('3D plane frame failed', err);
    }
    if (on && state) raf = requestAnimationFrame(frame);
  };

  // ── Free view: drag to turn, scroll or pinch to move in and out ────────────────────────────
  const container = map.getCanvasContainer();
  const pointers = new Map<number, { x: number; y: number }>();

  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!on) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    container.style.cursor = 'grabbing';
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
  };

  const onPointerMove = (e: PointerEvent) => {
    const last = pointers.get(e.pointerId);
    if (!on || !last) return;
    if (pointers.size >= 2) {
      // Two fingers: the change in how far apart they are moves the camera in or out.
      const was = spread();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = spread();
      if (was > 0 && now > 0) distance = clampDistance(distance * (was / now));
      return;
    }
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // Dragging right turns the plane toward you, which is the camera going left round it.
    lookTarget = {
      yawDeg: wrapLookYaw(lookTarget.yawDeg - dx * DRAG_YAW_PER_PX),
      pitchDeg: clampLookPitch(lookTarget.pitchDeg - dy * DRAG_PITCH_PER_PX),
    };
  };

  const onPointerEnd = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      container.style.cursor = on ? 'grab' : '';
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (!on) return;
    e.preventDefault();
    // deltaMode 1 is lines, not pixels.
    const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    distance = clampDistance(distance * Math.exp(px * WHEEL_RATE));
  };

  container.addEventListener('pointerdown', onPointerDown);
  container.addEventListener('wheel', onWheel, { passive: false });

  function open(s: Omit<Plane3DState, 'receivedAt'>): void {
    if (on) return;
    on = true;
    flat = true;
    state = { ...s, receivedAt: performance.now() };
    follower.reset();
    follower.update({ lng: s.lng, lat: s.lat, altM: s.altM, headingDeg: s.headingDeg, speedKt: s.speedKt, onGround: s.onGround, at: performance.now() });
    const handlers: Partial<Record<HandlerName, boolean>> = {};
    for (const name of HANDLERS) handlers[name] = map[name]?.isEnabled?.() ?? false;
    before = {
      projection: map.getProjection?.()?.type === 'mercator' ? 'mercator' : 'globe',
      maxPitch: map.getMaxPitch(),
      keyboard: map.keyboard.isEnabled(),
      sky: map.getSky?.(),
      handlers,
      touchAction: container.style.touchAction,
      cursor: container.style.cursor,
    };
    map.setProjection({ type: 'mercator' });
    map.setSky(PLANE_SKY);
    window.dispatchEvent(new CustomEvent('plane-3d-look', { detail: { open: true } }));
    setImagery(map, IMAGERY_PLANE);
    map.setMaxPitch(MAX_PITCH_DEG);
    // The view is ours now: the map's own pan and zoom would move the plane off the middle, and
    // the arrow keys turn the camera round the plane instead of panning.
    for (const name of HANDLERS) map[name]?.disable?.();
    map.keyboard.disable();
    container.style.touchAction = 'none';
    container.style.cursor = 'grab';
    lookTarget = LOOK_REST;
    shownLook = LOOK_REST;
    lastSun = 0;
    sunLook = null;
    distance = 1;
    shown = null;
    lastFrame = 0;
    addLayer();
    entry = { at: performance.now(), from: readCamera() };
    void loadManifest().then(m => {
      manifest = m;
    });
    raf = requestAnimationFrame(frame);
  }

  function close(notify: boolean): void {
    if (!on) return;
    on = false;
    flat = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    entry = null;
    shown = null;
    state = null;
    follower.reset();
    lastFrame = 0;
    pointers.clear();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerEnd);
    window.removeEventListener('pointercancel', onPointerEnd);
    layer.setPose(null);
    layer.setModel(null, false);
    try {
      if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
    } catch {
      /* the style is being replaced */
    }
    const was = before;
    before = null;
    removeNight();
    nightOpacity = 0;
    setImagery(map, IMAGERY_REST);
    window.dispatchEvent(new CustomEvent('plane-3d-look', { detail: { open: false } }));
    if (was) {
      map.setProjection({ type: was.projection });
      // Put the style's own sky back, or none at all if it had none.
      try {
        map.setSky(was.sky ?? NO_SKY);
      } catch {
        /* the style is being replaced */
      }
      for (const name of HANDLERS) if (was.handlers[name]) map[name]?.enable?.();
      if (was.keyboard) map.keyboard.enable();
      container.style.touchAction = was.touchAction;
      container.style.cursor = was.cursor;
    }
    // Nothing else in the app can tilt the map back up, so put it at rest.
    const settleMap = () => {
      map.easeTo({ pitch: REST_PITCH, bearing: 0, duration: reducedMotion() ? 0 : REST_EASE_MS });
      map.once('moveend', () => {
        if (!on && was) map.setMaxPitch(was.maxPitch);
      });
    };
    // If the map is still moving, wait for it to finish.
    if (map.isMoving()) map.once('moveend', settleMap);
    else settleMap();
    if (notify) hooks.onExit();
  }

  // A new style takes the layer, the projection and the sky with it.
  map.on('style.load', () => {
    if (!on) return;
    map.setProjection({ type: 'mercator' });
    map.setSky(sunLook ? skyFor(sunLook) : PLANE_SKY);
    setImagery(map, sunLook ? imageryFor(sunLook) : IMAGERY_PLANE);
    addLayer();
    addNight();
  });

  window.addEventListener('keydown', e => {
    if (!on || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const step = lookKeyStep(e.key, e.shiftKey);
    if (!step) return;
    e.preventDefault();
    lookTarget = stepLook(lookTarget, step);
  });

  return {
    enter: open,
    exit: () => close(false),
    isOn: () => on,
    publish(s) {
      if (!on) return;
      state = { ...s, receivedAt: performance.now() };
      follower.update({ lng: s.lng, lat: s.lat, altM: s.altM, headingDeg: s.headingDeg, speedKt: s.speedKt, onGround: s.onGround, at: performance.now() });
      if (!raf) raf = requestAnimationFrame(frame);
    },
  };
}
