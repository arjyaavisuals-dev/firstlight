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
  blendPlans, chasePlan, clampLookPitch, easeLook, lerpAngleDeg, lookKeyStep, LOOK_REST, MAX_PITCH_DEG, MODEL_SCALE, poseAt,
  stepLook, travel, wrapLookYaw,
  type CameraPlan, type Look, type Plane3DState, type Pose,
} from './plane-3d-camera';
import { createPlaneLayer } from './plane-3d-layer';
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

// ── Smooth flight ──────────────────────────────────────────────────────────────────────────
// The drawn plane carries on at its own speed every frame, and is only nudged toward the
// published position, so a fresh position (once a second, and a bigger one every two minutes)
// is absorbed over a second or two instead of arriving as a jolt. The rates are per second.
const POSITION_RATE = 1.2;
const ALTITUDE_RATE = 0.6;
const HEADING_RATE = 2.5;
/** A plane this far from where it should be is a different plane or a bad fix: jump to it. */
const SNAP_M = 5000;
/** The longest step of time one frame is allowed to take, so a stalled tab does not leap. */
const MAX_STEP_S = 0.1;
const KT_TO_MS = 1852 / 3600;
const M_PER_DEG = 111_195;

const wrap180 = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;
const rate = (perSecond: number, dt: number) => 1 - Math.exp(-perSecond * Math.max(0, dt));

/** The plane carried on `dt` seconds along its heading at its speed. */
function carryOn(p: Pose, s: Plane3DState, dt: number): Pose {
  if (s.onGround || s.speedKt === null || !(s.speedKt > 0) || dt <= 0) return p;
  const next = travel(p.lat, p.lng, p.headingDeg, s.speedKt * KT_TO_MS * dt);
  return { ...p, lat: next.lat, lng: next.lng };
}

/** `from` moved a little of the way to `to`; position, altitude and heading each at their own pace. */
function settle(from: Pose, to: Pose, dt: number): Pose {
  const dLng = wrap180(to.lng - from.lng);
  const dLat = to.lat - from.lat;
  if (Math.hypot(dLat * M_PER_DEG, dLng * M_PER_DEG * Math.cos((to.lat * Math.PI) / 180)) > SNAP_M) return to;
  const kp = rate(POSITION_RATE, dt);
  const ka = rate(ALTITUDE_RATE, dt);
  const kh = rate(HEADING_RATE, dt);
  return {
    lng: wrap180(from.lng + dLng * kp),
    lat: from.lat + dLat * kp,
    altM: from.altM + (to.altM - from.altM) * ka,
    headingDeg: wrap360(lerpAngleDeg(from.headingDeg, to.headingDeg, kh)),
  };
}

/** The sky seen above the horizon in the 3D view: deep blue overhead, pale blue toward the horizon. */
const PLANE_SKY: SkySpecification = {
  'sky-color': '#2f7fe8',
  'horizon-color': '#bfe0ff',
  'fog-color': '#dcefff',
  'sky-horizon-blend': 0.6,
  'horizon-fog-blend': 0.5,
  // 1 keeps the haze behind the map, so the ground itself is not washed out.
  'fog-ground-blend': 1,
  'atmosphere-blend': 1,
};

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
  let shown: Pose | null = null;
  let lastFrame = 0;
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

  const addLayer = () => {
    if (!map.getLayer(LAYER_ID)) map.addLayer(layer as unknown as Parameters<MapLibreMap['addLayer']>[0]);
  };

  const frame = (now: number) => {
    raf = 0;
    if (!on || !state) return;

    const dt = lastFrame ? Math.min(MAX_STEP_S, Math.max(0, (now - lastFrame) / 1000)) : 0;
    lastFrame = now;
    const still = reducedMotion();
    const target = poseAt(state, now);
    // Carry the drawn plane on at its own speed, then nudge it toward where it should be.
    shown = shown ? settle(carryOn(shown, state, dt), target, dt) : target;
    shownLook = easeLook(shownLook, lookTarget, dt * 1000, still);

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
    raf = requestAnimationFrame(frame);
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
    map.setMaxPitch(MAX_PITCH_DEG);
    // The view is ours now: the map's own pan and zoom would move the plane off the middle, and
    // the arrow keys turn the camera round the plane instead of panning.
    for (const name of HANDLERS) map[name]?.disable?.();
    map.keyboard.disable();
    container.style.touchAction = 'none';
    container.style.cursor = 'grab';
    lookTarget = LOOK_REST;
    shownLook = LOOK_REST;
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
    map.setSky(PLANE_SKY);
    addLayer();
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
      if (!raf) raf = requestAnimationFrame(frame);
    },
  };
}
