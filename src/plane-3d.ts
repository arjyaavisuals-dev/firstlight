// The 3D view of the chosen plane: the map's camera flies behind and above it while a 3D model
// of the plane is drawn at its real position. Ported from Aegis Martin (src/lib/aircraft-follow.ts,
// MIT License), chase view only at first; now with terrain, cockpit, wing and drone views.
//
// planes.ts publishes where the plane is once a second; every frame this carries that on at the
// plane's own speed, moves the camera to match and tells the layer where to draw the model.
//
// While the view is open:
//  - the map switches from globe to mercator, because the model is placed with the mercator
//    matrix and only there does it sit exactly where the camera expects (it is put back on exit);
//  - the map may tilt up to 85°;
//  - the ground is real: elevation tiles lift the mountains; the
//    plane stands on the ground at an airport on a hill, and its shadow is on it;
//  - the sky above the horizon is blue (the map's own sky is put back on exit);
//  - the plane banks into turns and pitches to climb and descend;
//  - the view is free: dragging turns the camera round the plane, scrolling or pinching moves it
//    closer or further, and the arrow keys turn it in steps. The map's own pan and zoom are off,
//    so the plane stays in the middle; V changes between the chase, cockpit, wing and drone views,
//    H hides the instruments, and the 3D view button or Esc leaves.
import type { Map as MapLibreMap, SkySpecification } from 'maplibre-gl';
import {
  blendPlans, chasePlan, clampLookPitch, easeLook, lookKeyStep, LOOK_REST, MAX_PITCH_DEG, MODEL_SCALE,
  stepLook, wrapLookYaw,
  type CameraPlan, type Look, type Plane3DState, type Pose, travel,
} from './plane-3d-camera';
import { createFollower } from './plane-3d-flight';
import { createPlane3DHud } from './plane-3d-hud';
import { createPlaneLayer } from './plane-3d-layer';
import { createChaseRig } from './plane-3d-rig';
import {
  cameraAltOf, cockpitPlan, COCKPIT_EYE_FRAC, DRONE_DISTANCE, DRONE_YAW_DEG_S, LEVEL, nextView, stepAttitude,
  type AttitudeState, type ViewId,
} from './plane-3d-view';
import { createWingView, WING_MAX_TURN_DEG } from './plane-3d-wing';
import { lookForElevation, sunPosition, type SunLook } from './sun';
import { creditHtml, entryFor, loadManifest, PLACEHOLDER_LENGTH_M, type Manifest, type ModelEntry } from './plane-3d-models';
import { slotTargets, toEastNorth, type FormationId, type Stack } from './formation';
import { cues, settled, stepMotion, thrustOf, type Motion } from './formation-motion';

const LAYER_ID = 'plane-3d';
/** An empty source whose only job is to put the aircraft model's credit on the map while it is drawn. */
const MODEL_CREDIT = 'plane-model-credit';
const FLY_IN_MS = 1400;
/** How long the camera takes to sweep from one view to another. */
const VIEW_BLEND_MS = 600;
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

const KT_TO_MS = 1852 / 3600;

/** The haze colour by day: what the far ground and the unloaded far tiles fade into. */
const DAY_FOG = '#9dbce0';

/** The sky seen above the horizon in the 3D view: deep blue overhead, pale blue toward the horizon. */
const PLANE_SKY: SkySpecification = {
  'sky-color': '#2f7fe8',
  'horizon-color': '#a6c8ee',
  'fog-color': DAY_FOG,
  // A wide, soft band from the horizon into the blue above, and from the haze into the horizon.
  'sky-horizon-blend': 0.5,
  'horizon-fog-blend': 0.75,
  // Aerial perspective: 0 is the ground under the plane and 1 the horizon. The haze is kept to the
  // far distance, so the ground below and nearby stays clear.
  'fog-ground-blend': 0.7,
  'atmosphere-blend': 1,
};

/** The satellite look is dimmed for the globe; under a plane it is drawn at full brightness. */
const IMAGERY_PLANE = { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-saturation': 0, 'raster-contrast': 0.04, 'raster-brightness-max': 1 } as const;
/** The imagery at full strength by day and dimmed after dark. */
const imageryFor = (look: SunLook) => ({
  ...IMAGERY_PLANE,
  'raster-brightness-max': look.imagery,
  // After dark the ground loses its colour, as it does in moonlight.
  'raster-saturation': IMAGERY_PLANE['raster-saturation'] - (1 - look.imagery) * 0.75,
  'raster-contrast': IMAGERY_PLANE['raster-contrast'] + (1 - look.imagery) * 0.15,
});
const IMAGERY_REST = { 'raster-opacity': 0.85, 'raster-fade-duration': 300, 'raster-saturation': 0, 'raster-contrast': 0, 'raster-brightness-max': 1 } as const;

/** The satellite look's background layer: the colour that shows where the imagery has not arrived yet. */
const BACKGROUND = 'base';
const BACKGROUND_REST = '#0e0e0e';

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

// ── Terrain ────────────────────────────────────────────────────────────────────────────────────────────────
// Elevation tiles (Mapzen's, on AWS: keyless and open) lift the ground into mountains and
// valleys, with the imagery draped over them.
const DEM_SOURCE = 'plane-3d-dem';
// Elevation detail stops here: seen from the air the hills look much the same, for far fewer tiles.
const DEM_MAX_ZOOM = 12;
// Heights are drawn a little taller than life so that far ranges still read as mountains. Costs nothing.
const TERRAIN_EXAGGERATION = 1.2;
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
/** The drawn ground height closes on the measured one with this time constant, s. */
const GROUND_TAU_S = 0.35;
/** The camera rises over high ground with this time constant, s, and stays this far above it, m. */
const LIFT_TAU_S = 0.8;
const CLEARANCE_M = 120;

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
const wrap180 = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const ease = (dt: number, tau: number) => 1 - Math.exp(-Math.max(0, dt) / tau);

/** How far behind its place, in slot sizes, an escort that joins a formation starts, and flies up from. */
const JOIN_FROM_BEHIND = 3;

/** The planes flying with the lead: the formation they hold, and for each its model, its paint (a CSS colour) and its height. */
export type EscortSetup = {
  formation: FormationId;
  spacing: number;
  escorts: readonly { entry: ModelEntry | null; tint: string | null; stack: Stack }[];
};

/** What may be asked of the view beyond following a real plane (the escort mission uses all three). */
export type EnterOptions = {
  /** Where the plane is at a time, in place of steering it toward published positions: for a flight that is made up. */
  drive?: (now: number) => Pose | null;
  /** The model to draw for the plane, in place of the one its type code picks; null is the placeholder. */
  lead?: ModelEntry | null;
  /** How far back the camera starts, as a multiple of its usual distance. */
  distance?: number;
};

export type Plane3D = {
  /** Open the view on the plane described by `state`. */
  enter(state: Omit<Plane3DState, 'receivedAt'>, options?: EnterOptions): void;
  /** Fly these planes with the lead, or none with null; may change while the view is open. */
  setEscorts(setup: EscortSetup | null): void;
  /** Change the lead's model while the view is open (null is the placeholder). */
  setLead(entry: ModelEntry | null): void;
  /** Close it, putting the map back as it was. */
  exit(): void;
  isOn(): boolean;
  /** Where the plane is now; called every second while it is chosen. */
  publish(state: Omit<Plane3DState, 'receivedAt'>): void;
};

export function createPlane3D(map: MapLibreMap, hooks: { onExit: () => void }): Plane3D {
  const layer = createPlaneLayer(LAYER_ID);
  const hud = createPlane3DHud({ onView: id => setView(id) });
  const wing = createWingView(map);
  let on = false;
  let state: Plane3DState | null = null;
  let manifest: Manifest | null = null;
  /** The credit line now on the map, if any. */
  let creditNow: string | null = null;
  let raf = 0;
  let entry: { at: number; from: CameraPlan; ms: number } | null = null;
  const follower = createFollower();
  /** Smooths the chase and drone cameras' heading and distance. */
  const rig = createChaseRig();
  let shown: Pose | null = null;
  let lastFrame = 0;
  let lastSun = 0;
  let nightOpacity = 0;
  let sunLook: SunLook | null = null;
  let sunNow: { azimuthDeg: number; elevationDeg: number } | null = null;
  let lookTarget: Look = LOOK_REST;
  let shownLook: Look = LOOK_REST;
  /** How far the camera is from the plane, as a multiple of its usual distance. */
  let distance = 1;
  let view: ViewId = 'chase';
  // A made-up flight and the planes flying with it (the escort mission); none while following a real plane.
  let drive: ((now: number) => Pose | null) | null = null;
  let leadOverride: { entry: ModelEntry | null } | null = null;
  let escortSetup: EscortSetup | null = null;
  /** Where each escort is on its way to its slot, in the lead's frame; empty until the formation first forms. */
  let escortMotion: Motion[] = [];
  /** The camera's distance when it is not being moved, as a multiple of its usual one. */
  let baseDistance = 1;
  // Terrain
  let terrainOn = false;
  /** The ground's height under the plane, m, eased; groundReady says it has been measured. */
  let groundM = 0;
  let groundReady = false;
  let camLift = 0;
  // How the plane sits
  let attitude: AttitudeState = LEVEL;
  let prevFlight: { headingDeg: number; altM: number } | null = null;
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

  /** Change the camera view. */
  function setView(next: ViewId, announce = true): void {
    // Sweep to the new view from where the camera is. The window seat has its own frame, so it cuts.
    if (announce && next !== 'wing' && view !== 'wing') entry = { at: performance.now(), from: readCamera(), ms: VIEW_BLEND_MS };
    else if (announce) entry = null;
    // Asking for the wing again moves to the window on the other side.
    if (next === 'wing' && view === 'wing') wing.flip();
    if (next !== 'wing') wing.stop();
    view = next;
    lookTarget = LOOK_REST;
    shownLook = LOOK_REST;
    distance = next === 'drone' ? DRONE_DISTANCE * baseDistance : baseDistance;
    rig.reset();
    layer.setVisible(next !== 'cockpit' && next !== 'wing');
    hud.setView(next, announce);
  }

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

  /** Night layers exist only while they show: by day their tiles would be loaded and drawn for nothing. */
  const syncNight = () => {
    if (nightOpacity > 0) addNight();
    else removeNight();
  };

  /** Tint what shows through where far imagery is still loading, so it reads as haze and not as black patches. */
  const paintBackground = (color: string) => {
    try {
      if (map.getLayer(BACKGROUND)) map.setPaintProperty(BACKGROUND, 'background-color', color);
    } catch {
      /* the style is being replaced */
    }
  };

  const removeCredit = () => {
    try {
      if (map.getLayer(MODEL_CREDIT)) map.removeLayer(MODEL_CREDIT);
      if (map.getSource(MODEL_CREDIT)) map.removeSource(MODEL_CREDIT);
    } catch {
      /* the style is being replaced */
    }
    creditNow = null;
  };

  /** Put the model's credit in the map's attribution, or take it down. Asked for every frame, so a style change that wipes it is put right at once. */
  const showCredit = (html: string | null) => {
    if (html === creditNow) return;
    removeCredit();
    if (!html) return;
    try {
      map.addSource(MODEL_CREDIT, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: html });
      map.addLayer({ id: MODEL_CREDIT, type: 'circle', source: MODEL_CREDIT });
      creditNow = html;
    } catch {
      /* the style is being replaced: the next frame tries again */
    }
  };

  /** Lift the ground: elevation tiles as terrain. The imagery brings its own light and shade. */
  const addTerrain = () => {
    try {
      if (!map.getSource(DEM_SOURCE)) {
        map.addSource(DEM_SOURCE, {
          type: 'raster-dem',
          tiles: [DEM_TILES],
          tileSize: 256,
          maxzoom: DEM_MAX_ZOOM,
          encoding: 'terrarium',
          attribution: 'Terrain &copy; Mapzen, AWS Terrain Tiles',
        });
      }
      map.setTerrain({ source: DEM_SOURCE, exaggeration: TERRAIN_EXAGGERATION });
      terrainOn = true;
    } catch (err) {
      terrainOn = false;
      console.warn('[plane-3d] no terrain:', err instanceof Error ? err.message : err);
    }
  };

  const removeTerrain = () => {
    terrainOn = false;
    try {
      map.setTerrain(null);
    } catch {
      /* the style is being replaced */
    }
  };

  /** The height of the ground at a place, m, or null when there is no terrain or it has not arrived. */
  const groundAt = (lng: number, lat: number): number | null => {
    if (!terrainOn) return null;
    try {
      const e = map.queryTerrainElevation([lng, lat]);
      return typeof e === 'number' && Number.isFinite(e) ? e : null;
    } catch {
      return null;
    }
  };

  /**
   * How far the camera must be raised to stay above the ground where it is. MapLibre is told not to
   * move it with the terrain (that jolted the view as mountains loaded), so this does it, smoothly.
   */
  const keepClear = (plan: CameraPlan, viewportH: number, dt: number) => {
    const altM = cameraAltOf(plan, viewportH);
    const at = travel(plan.center.lat, plan.center.lng, plan.bearing + 180, altM * Math.tan((plan.pitch * Math.PI) / 180));
    const ground = groundAt(at.lng, at.lat);
    const need = ground === null ? 0 : Math.max(0, ground + CLEARANCE_M - (altM - camLift));
    camLift += (need - camLift) * ease(dt, LIFT_TAU_S);
  };

  const addLayer = () => {
    if (!map.getLayer(LAYER_ID)) map.addLayer(layer as unknown as Parameters<MapLibreMap['addLayer']>[0]);
  };

  /** Light the sky, the ground and the model for the sun where the plane is now. */
  const applySun = (lng: number, lat: number) => {
    const pos = sunPosition(new Date(), lat, lng);
    sunLook = lookForElevation(pos.elevationDeg);
    sunNow = { azimuthDeg: pos.azimuthDeg, elevationDeg: pos.elevationDeg };
    try {
      map.setSky(skyFor(sunLook));
    } catch {
      /* the style is being replaced */
    }
    setImagery(map, imageryFor(sunLook));
    paintBackground(sunLook.fog);
    nightOpacity = nightShare(pos.elevationDeg);
    syncNight();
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
      shown = (drive ? drive(now) : follower.step(now)) ?? shown;
      // The drone circles on its own until the viewer takes hold of the view.
      if (view === 'drone' && pointers.size === 0 && !still) {
        lookTarget = { yawDeg: wrapLookYaw(lookTarget.yawDeg + DRONE_YAW_DEG_S * dt), pitchDeg: lookTarget.pitchDeg };
      }
      shownLook = easeLook(shownLook, lookTarget, dt * 1000, still);
      if (shown) {
        if (now - lastSun > SUN_EVERY_MS) {
          lastSun = now;
          applySun(shown.lng, shown.lat);
        }
        // A tilt near the horizon needs more than the map's usual limit.
        if (map.getMaxPitch() < MAX_PITCH_DEG) map.setMaxPitch(MAX_PITCH_DEG);
        const height = map.getCanvas().clientHeight || 800;
        const model = leadOverride ? leadOverride.entry : manifest ? entryFor(manifest, state.typeCode, state.helicopter) : null;
        const lengthM = model?.lengthM ?? PLACEHOLDER_LENGTH_M;
        showCredit(model?.credit ? creditHtml(model.credit) : null);
        const onGround = state.onGround;

        // The ground under the plane, and where MapLibre really put the camera last frame.
        const ground = groundAt(shown.lng, shown.lat);
        if (ground !== null) {
          groundM = groundReady ? groundM + (ground - groundM) * ease(dt, GROUND_TAU_S) : ground;
          groundReady = true;
        }
        // A plane on the ground stands on it, and one in the air is never drawn under it.
        const floor = groundM + layer.restHeightM();
        const drawn: Pose = {
          lng: shown.lng,
          lat: shown.lat,
          altM: onGround ? floor : Math.max(shown.altM, floor),
          headingDeg: shown.headingDeg,
        };

        // It banks into turns and pitches with its climb.
        if (prevFlight && dt > 0.0005) {
          attitude = stepAttitude(attitude, {
            dtS: dt,
            turnDegS: wrap180(shown.headingDeg - prevFlight.headingDeg) / dt,
            climbMs: (shown.altM - prevFlight.altM) / dt,
            speedMs: (state.speedKt ?? 0) * KT_TO_MS,
            onGround,
          });
        }
        prevFlight = { headingDeg: shown.headingDeg, altM: shown.altM };
        layer.setAttitude({ rollDeg: attitude.bankDeg, pitchDeg: attitude.pitchDeg, groundM });

        let plan: CameraPlan;
        const eyeAbove = COCKPIT_EYE_FRAC * lengthM;
        const eye = onGround ? groundM + eyeAbove : Math.max(shown.altM, groundM + eyeAbove);
        if (view === 'cockpit') {
          plan = cockpitPlan(drawn, eye + camLift, lengthM, height, shownLook);
        } else if (view === 'wing') {
          plan = wing.frame({
            pose: drawn,
            eyeAltM: eye + camLift,
            viewportH: height,
            look: shownLook,
            bankDeg: attitude.bankDeg,
            model,
            ready: manifest !== null || leadOverride !== null,
            sun: sunLook && sunNow ? { ...sunNow, color: sunLook.light, power: sunLook.sunPower, ambient: sunLook.ambient } : null,
            still,
          });
        } else {
          // The camera trails the plane's turns a little, and eases in and out.
          const eased = rig.step({ headingDeg: drawn.headingDeg, distance }, dt, still);
          // The camera keeps a number of model lengths back, so scaling the length moves it in or out.
          plan = chasePlan({ ...drawn, headingDeg: eased.headingDeg, altM: drawn.altM + camLift }, lengthM * MODEL_SCALE * eased.distance, height, shownLook);
        }

        const t = entry && !still ? Math.min(1, (now - entry.at) / entry.ms) : 1;
        const cam = entry && t < 1 ? blendPlans(entry.from, plan, smoothstep(Math.max(0, t))) : plan;
        map.jumpTo({ center: [cam.center.lng, cam.center.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch });
        keepClear(cam, height, dt);

        // Until the manifest is read nothing is drawn, so the plane never changes shape.
        layer.setModel(model, manifest !== null);
        layer.setPose(drawn);
        // The escorts hold their places in the lead's own frame, so they turn with it.
        const setup = escortSetup;
        if (setup) {
          const { slots, unitM } = slotTargets({
            formation: setup.formation,
            spacing: setup.spacing,
            leadLengthM: lengthM,
            leadSpanM: model?.spanM,
            escorts: setup.escorts.map(e => ({ lengthM: e.entry?.lengthM ?? PLACEHOLDER_LENGTH_M, spanM: e.entry?.spanM, stack: e.stack })),
          });
          // A formation that has just been asked for starts formed. After that a change is flown to, not jumped to:
          // a formation with more or fewer places keeps the planes already flying, which go to their new places, and
          // each plane it adds comes up from behind.
          if (escortMotion.length === 0) {
            escortMotion = slots.map(settled);
          } else if (escortMotion.length !== slots.length) {
            const flying = escortMotion;
            escortMotion = slots.map((s, i) => flying[i] ?? {
              ...settled(s),
              forwardM: s.forwardM - JOIN_FROM_BEHIND * unitM,
              // One that is to fly in line with the lead starts beside it, so it does not come up through it.
              rightM: s.rightM !== 0 ? s.rightM : 1.5 * unitM,
            });
          }
          escortMotion = escortMotion.map((m, i) => stepMotion(m, slots[i], unitM, dt));
          layer.setEscorts(escortMotion.map((m, i) => ({
            entry: setup.escorts[i].entry,
            tint: setup.escorts[i].tint,
            ...toEastNorth(m.forwardM, m.rightM, drawn.headingDeg),
            upM: m.upM,
            thrust: thrustOf(m, unitM),
            ...(() => {
              const c = cues(m, unitM);
              return { bankDeg: c.bankDeg, headingDeg: c.headingDeg, pitchDeg: c.pitchDeg };
            })(),
          })));
        }

        hud.update({
          headingDeg: shown.headingDeg,
          altM: shown.altM,
          speedKt: state.speedKt,
          vsMs: attitude.vsMs,
          rollDeg: attitude.bankDeg,
          pitchDeg: attitude.pitchDeg,
          aglM: terrainOn && groundReady ? Math.max(0, shown.altM - groundM) : null,
          onGround,
          sunAzimuthDeg: sunNow?.azimuthDeg ?? null,
          sunElevationDeg: sunNow?.elevationDeg ?? null,
          camBearingDeg: cam.bearing,
          camPitchDeg: cam.pitch,
          haze: sunLook?.fog ?? DAY_FOG,
          lng: shown.lng,
          lat: shown.lat,
          typeCode: state.typeCode,
        });
      }
    } catch (err) {
      console.error('3D plane frame failed', err);
    }
    if (on && state) raf = requestAnimationFrame(frame);
  };

  // ── Free view: drag to turn, scroll or pinch to move in and out ───────────────────────────────────────────────────────────────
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
    let yawDeg = wrapLookYaw(lookTarget.yawDeg - dx * DRAG_YAW_PER_PX);
    // At a window the head only turns so far.
    if (view === 'wing') yawDeg = Math.min(WING_MAX_TURN_DEG, Math.max(-WING_MAX_TURN_DEG, yawDeg));
    lookTarget = {
      yawDeg,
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

  function open(s: Omit<Plane3DState, 'receivedAt'>, options: EnterOptions = {}): void {
    if (on) return;
    on = true;
    flat = true;
    drive = options.drive ?? null;
    // Contrails and afterburner glow belong to the escort mission, not to following a real plane.
    layer.setEffects(drive !== null);
    leadOverride = options.lead !== undefined ? { entry: options.lead } : null;
    baseDistance = options.distance !== undefined ? clampDistance(options.distance) : 1;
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
    map.setCenterClampedToGround(false);
    window.dispatchEvent(new CustomEvent('plane-3d-look', { detail: { open: true } }));
    setImagery(map, IMAGERY_PLANE);
    paintBackground(DAY_FOG);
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
    sunNow = null;
    distance = baseDistance;
    shown = null;
    lastFrame = 0;
    groundM = 0;
    groundReady = false;
    camLift = 0;
    attitude = LEVEL;
    prevFlight = null;
    addLayer();
    // Not gated on isStyleLoaded(), which is false while tiles are still arriving. If the style is
    // being swapped for satellite this fails harmlessly, and 'style.load' adds the terrain.
    addTerrain();
    setView('chase', false);
    hud.show();
    entry = { at: performance.now(), from: readCamera(), ms: FLY_IN_MS };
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
    hud.hide();
    wing.stop();
    drive = null;
    layer.setEffects(false);
    leadOverride = null;
    escortSetup = null;
    escortMotion = [];
    baseDistance = 1;
    layer.setEscorts(null);
    layer.setPose(null);
    layer.setModel(null, false);
    layer.setVisible(true);
    view = 'chase';
    camLift = 0;
    try {
      if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
    } catch {
      /* the style is being replaced */
    }
    const was = before;
    before = null;
    // The terrain goes first: it cannot be on the globe.
    removeTerrain();
    removeNight();
    removeCredit();
    nightOpacity = 0;
    setImagery(map, IMAGERY_REST);
    paintBackground(BACKGROUND_REST);
    window.dispatchEvent(new CustomEvent('plane-3d-look', { detail: { open: false } }));
    if (was) {
      map.setProjection({ type: was.projection });
      map.setCenterClampedToGround(true);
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

  // A new style takes the layer, the projection, the terrain and the sky with it.
  map.on('style.load', () => {
    if (!on) return;
    map.setProjection({ type: 'mercator' });
    map.setSky(sunLook ? skyFor(sunLook) : PLANE_SKY);
    setImagery(map, sunLook ? imageryFor(sunLook) : IMAGERY_PLANE);
    paintBackground(sunLook ? sunLook.fog : DAY_FOG);
    addLayer();
    addTerrain();
    syncNight();
    // The new style has no credit source; the next frame puts it back.
    creditNow = null;
  });

  window.addEventListener('keydown', e => {
    if (!on || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === 'v' || e.key === 'V') {
      e.preventDefault();
      setView(nextView(view));
      return;
    }
    if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      hud.toggleInstruments();
      return;
    }
    const step = lookKeyStep(e.key, e.shiftKey);
    if (!step) return;
    e.preventDefault();
    lookTarget = stepLook(lookTarget, step);
  });

  return {
    enter: open,
    exit: () => close(false),
    isOn: () => on,
    setEscorts(setup) {
      escortSetup = setup;
      if (!setup) {
        escortMotion = [];
        layer.setEscorts(null);
      }
    },
    setLead(entry) {
      if (on) leadOverride = { entry };
    },
    publish(s) {
      if (!on) return;
      state = { ...s, receivedAt: performance.now() };
      // A made-up flight is placed by its own clock, not steered toward positions.
      if (!drive) {
        follower.update({ lng: s.lng, lat: s.lat, altM: s.altM, headingDeg: s.headingDeg, speedKt: s.speedKt, onGround: s.onGround, at: performance.now() });
      }
      if (!raf) raf = requestAnimationFrame(frame);
    },
  };
}
