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
//  - the map may tilt up to 85°, and the arrow keys turn the camera round the plane, not pan the map;
//  - the sky above the horizon is blue (the map's own sky is put back on exit);
//  - dragging, scrolling or pinching the map leaves the view.
import type { Map as MapLibreMap, SkySpecification } from 'maplibre-gl';
import {
  approachPose, blendPlans, chasePlan, easeLook, lookKeyStep, LOOK_REST, MAX_PITCH_DEG, MODEL_SCALE, poseAt, stepLook,
  type CameraPlan, type Look, type Plane3DState, type Pose,
} from './plane-3d-camera';
import { createPlaneLayer } from './plane-3d-layer';
import { entryFor, loadManifest, PLACEHOLDER_LENGTH_M, type Manifest } from './plane-3d-models';

const LAYER_ID = 'plane-3d';
const FLY_IN_MS = 1400;
/** The map's own tilt when it is at rest (see main.ts). */
const REST_PITCH = 20;
const REST_EASE_MS = 800;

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

let flat = false;
/** Whether the 3D view has the map flat (mercator) right now: main.ts asks before it makes the map a globe again. */
export const plane3DIsFlat = (): boolean => flat;

const smoothstep = (t: number) => t * t * (3 - 2 * t);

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
  let before: {
    projection: 'globe' | 'mercator';
    maxPitch: number;
    keyboard: boolean;
    sky: SkySpecification | undefined;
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

    const dt = lastFrame ? Math.min(0.25, (now - lastFrame) / 1000) : 0;
    lastFrame = now;
    const still = reducedMotion();
    shown = approachPose(shown, poseAt(state, now), dt);
    shownLook = easeLook(shownLook, lookTarget, dt * 1000, still);

    // A tilt near the horizon needs more than the map's usual limit.
    if (map.getMaxPitch() < MAX_PITCH_DEG) map.setMaxPitch(MAX_PITCH_DEG);
    const height = map.getCanvas().clientHeight || 800;
    const model = manifest ? entryFor(manifest, state.typeCode, state.helicopter) : null;
    const plan = chasePlan(shown, (model?.lengthM ?? PLACEHOLDER_LENGTH_M) * MODEL_SCALE, height, shownLook);

    const t = entry && !still ? Math.min(1, (now - entry.at) / FLY_IN_MS) : 1;
    const cam = entry && t < 1 ? blendPlans(entry.from, plan, smoothstep(t)) : plan;
    map.jumpTo({ center: [cam.center.lng, cam.center.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch });

    // Until the manifest is read nothing is drawn, so the plane never changes shape.
    layer.setModel(model, manifest !== null);
    layer.setPose(shown);
    raf = requestAnimationFrame(frame);
  };

  function open(s: Omit<Plane3DState, 'receivedAt'>): void {
    if (on) return;
    on = true;
    flat = true;
    state = { ...s, receivedAt: performance.now() };
    before = {
      projection: map.getProjection?.()?.type === 'mercator' ? 'mercator' : 'globe',
      maxPitch: map.getMaxPitch(),
      keyboard: map.keyboard.isEnabled(),
      sky: map.getSky?.(),
    };
    map.setProjection({ type: 'mercator' });
    map.setSky(PLANE_SKY);
    map.setMaxPitch(MAX_PITCH_DEG);
    // The arrow keys turn the camera round the plane; they must not pan the map as well.
    map.keyboard.disable();
    lookTarget = LOOK_REST;
    shownLook = LOOK_REST;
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
      if (was.keyboard) map.keyboard.enable();
    }
    // Nothing else in the app can tilt the map back up, so put it at rest.
    const settle = () => {
      map.easeTo({ pitch: REST_PITCH, bearing: 0, duration: reducedMotion() ? 0 : REST_EASE_MS });
      map.once('moveend', () => {
        if (!on && was) map.setMaxPitch(was.maxPitch);
      });
    };
    // If the viewer is in the middle of a drag or a zoom, wait for them to finish.
    if (map.isMoving()) map.once('moveend', settle);
    else settle();
    if (notify) hooks.onExit();
  }

  // A move with an originalEvent is the viewer's; ours has none.
  map.on('movestart', (e: { originalEvent?: unknown }) => {
    if (on && e.originalEvent) close(true);
  });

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
