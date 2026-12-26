// The chosen plane as a 3D model on the map. Ported from Aegis Martin
// (src/lib/aircraft-3d-layer.ts, MIT License).
//
// A MapLibre custom layer that draws one model with three.js, in the map's own WebGL context.
// It is drawn at the plane's real position, altitude and heading, MODEL_SCALE times life size
// so it can be seen from the chase camera.
//
// three.js draws in a frame of X east, Y up, Z south. The layer's projection matrix is
// MapLibre's mercator matrix times a translation to the plane, a scale from metres to mercator
// units, and a swap of Y and Z into mercator's east, south, up. That swap is a mirror, which
// is right: mercator is itself a mirror of east, north, up. The heading is a rotation of the
// model, not of the matrix, so the light stays fixed to the world rather than turning with the
// plane.
//
// That matrix holds the camera too. Reflections and glints need to know where the camera is, so
// it is found from the matrix each frame and handed to three.js as its own camera.
//
// The mercator matrix is exact only on the mercator projection, which is why plane-3d.ts
// switches the map from globe to mercator while the 3D view is open.
//
// Precision: the matrix maps mercator units (0..1 across the whole world) to the screen, so at
// the zoom of the chase camera its entries are in the millions, and a 32-bit float can only say
// them to within a pixel or more. The model would then shiver on screen as the camera moves.
// MapLibre also hands over the same matrix in 64 bits (modelViewProjectionMatrix); this uses
// that one when it agrees with the 32-bit one, and the 32-bit one otherwise.
//
// Looks: the model is drawn with filmic tone mapping, lit by the sun and the sky, and reflects a
// plain sky-and-ground environment (plane-3d-env.ts). It carries navigation lights, banks and
// pitches with its flight path, and casts a soft shadow on the ground.
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { MercatorCoordinate } from 'maplibre-gl';
import type * as ThreeNS from 'three';
import { MODEL_SCALE, yawForHeading, type Pose } from './plane-3d-camera';
import { createShadow, measureModel, type Measure, type Shadow } from './plane-3d-extras';
import { buildModel, PLACEHOLDER_LENGTH_M, type Built, type ModelEntry } from './plane-3d-models';
import { emitterPoints, enginesFor, type Vec3 } from './engines';
import { createEffects, type Effects, type Glow } from './plane-3d-effects';
import { createEnvironment } from './plane-3d-env';
import { createNavLights, type NavLights } from './plane-3d-navlights';

/** How strongly the environment shows on the model in full daylight. */
const ENV_INTENSITY = 1.2;

/** How the plane sits: banked, pitched, and how high the ground is beneath it. */
export type Attitude = { rollDeg: number; pitchDeg: number; groundM: number };

/** A plane flying with the lead: which model, how it is painted, and where it is from the lead, in metres. */
export type EscortDraw = {
  entry: ModelEntry | null;
  tint: string | null;
  eastM: number;
  northM: number;
  upM: number;
  /** How far the escort leans into a manoeuvre, on top of the lead's own bank, heading and pitch; 0 when flying level in its slot. */
  bankDeg?: number;
  headingDeg?: number;
  pitchDeg?: number;
  /** How hard its engines are working, 0 (idling) to 1 (full afterburner): a plane with an afterburner glows and flares with it. */
  thrust?: number;
};

/** An escort's model, its size and its shadow. The model arrives after it is asked for, and is rebuilt when what is asked for changes. */
type Wing = { key: string; token: number; built: Built | null; size: Measure | null; shadow: Shadow | null; glow: Glow | null; emit: Vec3[]; lengthM: number };

export interface PlaneLayer extends CustomLayerInterface {
  /** Which model to draw: null draws the placeholder. `show` false draws nothing. */
  setModel(entry: ModelEntry | null, show?: boolean): void;
  /** Where the plane is and which way it points; null draws none. */
  setPose(pose: Pose | null): void;
  /** The sun's place in the sky and the light it gives, so the model is lit as the ground is. */
  setSun(sun: { azimuthDeg: number; elevationDeg: number; color: string; power: number; ambient: number }): void;
  /** The bank and pitch to draw it at, and the ground's height for its shadow. */
  setAttitude(attitude: Attitude): void;
  /** Hide the model (as in the cockpit) while its shadow and the world stay. */
  setVisible(visible: boolean): void;
  /** The planes flying with the lead: each is drawn at its offset from the lead and turned and banked as the lead is. null draws none. */
  setEscorts(escorts: readonly EscortDraw[] | null): void;
  /** Contrails behind the engines and glow at the afterburners' nozzles: on for the escort mission, off for real planes. */
  setEffects(on: boolean): void;
  /** How far the model's lowest point is below its middle, in metres as drawn: lift it this much to stand it on the ground. */
  restHeightM(): number;
}

/** Whether two 4×4 matrices are the same one, to within the rounding of a 32-bit float. */
function agree(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length < 16 || b.length < 16) return false;
  let big = 0;
  let diff = 0;
  for (let i = 0; i < 16; i++) {
    big = Math.max(big, Math.abs(a[i]), Math.abs(b[i]));
    diff = Math.max(diff, Math.abs(a[i] - b[i]));
  }
  return big > 0 && diff <= 1e-4 * big;
}

const DEG = Math.PI / 180;

export function createPlaneLayer(id: string): PlaneLayer {
  let map: MapLibreMap | null = null;
  let gl: WebGL2RenderingContext | null = null;
  let three: typeof ThreeNS | null = null;
  let renderer: ThreeNS.WebGLRenderer | null = null;
  let scene: ThreeNS.Scene | null = null;
  let camera: ThreeNS.PerspectiveCamera | null = null;
  // Kept between frames so that drawing one allocates nothing.
  let place: ThreeNS.Matrix4 | null = null;
  let scaling: ThreeNS.Matrix4 | null = null;
  let swap: ThreeNS.Matrix4 | null = null;
  let full: ThreeNS.Matrix4 | null = null;
  let inverse: ThreeNS.Matrix4 | null = null;
  let eye: ThreeNS.Vector4 | null = null;
  let environment: ThreeNS.WebGLRenderTarget | null = null;
  let environmentTried = false;
  let navLights: NavLights | null = null;
  let current: Built | null = null;
  let size: Measure | null = null;
  let shadow: Shadow | null = null;
  let entry: ModelEntry | null = null;
  let show = false;
  let visible = true;
  /** What the last rebuild was for, so a repeat request changes nothing. */
  let requested = '';
  let token = 0;
  let pose: Pose | null = null;
  let attitude: Attitude = { rollDeg: 0, pitchDeg: 0, groundM: 0 };
  let gone = true;
  let sky: ThreeNS.HemisphereLight | null = null;
  let sun: ThreeNS.DirectionalLight | null = null;
  let light: { azimuthDeg: number; elevationDeg: number; color: string; power: number; ambient: number } | null = null;
  const wings: Wing[] = [];
  let wingDraws: readonly EscortDraw[] = [];
  // Contrails and exhaust glow (plane-3d-effects.ts), and where the lead's engines are.
  let fx: Effects | null = null;
  let effectsOn = false;
  let leadGlow: Glow | null = null;
  let leadEmit: Vec3[] = [];
  let leadLengthM = PLACEHOLDER_LENGTH_M;

  /** Put the glow for a model on its object (it is drawn in metres of the model, so it is not scaled with it). */
  const addGlow = (built: Built, e: ModelEntry | null): Glow | null => {
    const g = fx?.glow(e) ?? null;
    if (!g) return null;
    const k = (built.object as ThreeNS.Object3D).scale.x || 1;
    g.group.scale.setScalar(1 / k);
    g.group.traverse((o: ThreeNS.Object3D) => {
      o.frustumCulled = false;
    });
    built.object.add(g.group);
    return g;
  };

  const applySun = () => {
    if (!light || !sun || !sky || !scene) return;
    const az = (light.azimuthDeg * Math.PI) / 180;
    const el = (Math.max(light.elevationDeg, 2) * Math.PI) / 180;
    // Scene frame: east, up, south.
    sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    sun.color.set(light.color);
    sun.intensity = light.power;
    sky.color.set(light.color);
    // The environment is a daytime sky, so it is dimmed with the light. It also gives much of
    // the ambient light, so the sky light is halved while it is there.
    scene.environmentIntensity = ENV_INTENSITY * Math.min(1, Math.max(0.2, light.ambient / 1.5));
    sky.intensity = scene.environment ? light.ambient * 0.5 : light.ambient;
  };

  const clear = () => {
    if (current && scene) scene.remove(current.object);
    navLights?.dispose();
    navLights = null;
    leadGlow?.dispose();
    leadGlow = null;
    leadEmit = [];
    size = null;
    current?.dispose();
    current = null;
    shadow?.hide();
  };

  const rebuild = () => {
    if (!three || !scene) return;
    const key = show ? (entry ? `${entry.file}|${entry.lengthM}|${entry.nose}` : 'placeholder') : '';
    if (key === requested) return;
    requested = key;
    token += 1;
    clear();
    if (!show) return;
    const mine = token;
    const THREE = three;
    // Nothing is drawn until the model has arrived, so the plane never changes shape under the eye.
    void buildModel(THREE, entry).then(built => {
      if (mine !== token || !scene) {
        built.dispose();
        return;
      }
      // The model's size is read from its own shape, and before culling is switched off.
      try {
        size = measureModel(THREE, built.object);
      } catch (err) {
        console.warn('[plane-3d] could not measure the model', err instanceof Error ? err.message : err);
        size = null;
      }
      // The projection is not a camera three.js understands, so its own culling would guess wrong.
      built.object.traverse(o => {
        o.frustumCulled = false;
      });
      // After measuring, so the lights are not counted as part of the model's shape.
      try {
        navLights = createNavLights(THREE, built.object);
      } catch (err) {
        console.warn('[plane-3d] no navigation lights', err instanceof Error ? err.message : err);
      }
      scene.add(built.object);
      current = built;
      leadLengthM = entry?.lengthM ?? PLACEHOLDER_LENGTH_M;
      leadEmit = emitterPoints(enginesFor(entry, leadLengthM));
      leadGlow = addGlow(built, entry);
      map?.triggerRepaint();
    });
  };

  /** Take an escort's model off the scene, keeping its shadow. */
  const clearWing = (w: Wing) => {
    if (w.built && scene) scene.remove(w.built.object);
    w.glow?.dispose();
    w.glow = null;
    w.emit = [];
    w.built?.dispose();
    w.built = null;
    w.size = null;
    w.shadow?.hide();
  };

  /** Forget an escort entirely, shadow too, so whatever is asked for next is built afresh. */
  const dropWing = (w: Wing) => {
    w.token += 1;
    w.key = '';
    clearWing(w);
    if (w.shadow && scene) scene.remove(w.shadow.object);
    w.shadow?.dispose();
    w.shadow = null;
  };

  const rebuildWing = (w: Wing, d: EscortDraw | undefined) => {
    if (!three || !scene) return;
    // Escorts are drawn only while the lead is.
    const key = show && d ? `${d.entry ? `${d.entry.file}|${d.entry.lengthM}|${d.entry.nose}` : 'placeholder'}|${d.tint ?? ''}` : '';
    if (key === w.key) return;
    w.key = key;
    w.token += 1;
    clearWing(w);
    if (!key || !d) return;
    const mine = w.token;
    const THREE = three;
    void buildModel(THREE, d.entry, { tint: d.tint }).then(built => {
      if (mine !== w.token || !scene) {
        built.dispose();
        return;
      }
      try {
        w.size = measureModel(THREE, built.object);
      } catch (err) {
        console.warn('[plane-3d] could not measure an escort', err instanceof Error ? err.message : err);
        w.size = null;
      }
      built.object.traverse((o: ThreeNS.Object3D) => {
        o.frustumCulled = false;
      });
      scene.add(built.object);
      w.lengthM = d.entry?.lengthM ?? PLACEHOLDER_LENGTH_M;
      w.emit = emitterPoints(enginesFor(d.entry, w.lengthM));
      w.glow = addGlow(built, d.entry);
      if (!w.shadow) {
        w.shadow = createShadow(THREE);
        scene.add(w.shadow.object);
      }
      w.built = built;
      map?.triggerRepaint();
    });
  };

  /** Make the escorts match what was asked for: one per request, each with the model it wants. */
  const rebuildWings = () => {
    while (wings.length < wingDraws.length) wings.push({ key: '', token: 0, built: null, size: null, shadow: null, glow: null, emit: [], lengthM: PLACEHOLDER_LENGTH_M });
    while (wings.length > wingDraws.length) dropWing(wings.pop()!);
    wings.forEach((w, i) => rebuildWing(w, wingDraws[i]));
  };

  const start = async () => {
    const mod = await import('three');
    if (gone || !map || !gl) return;
    three = mod;
    // No setPixelRatio here: the canvas is the map's own, and the map's pixelRatio already sizes it.
    renderer = new mod.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    renderer.autoClear = false;
    // A film-like response, so bright paint and the sun's glint roll off instead of clipping.
    renderer.toneMapping = mod.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    scene = new mod.Scene();
    camera = new mod.PerspectiveCamera();
    place = new mod.Matrix4();
    scaling = new mod.Matrix4();
    full = new mod.Matrix4();
    inverse = new mod.Matrix4();
    eye = new mod.Vector4();
    // Scene (east, up, south) onto mercator (east, south, up).
    swap = new mod.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
    sky = new mod.HemisphereLight(0xdde8ff, 0x2a3340, 1.5);
    scene.add(sky);
    sun = new mod.DirectionalLight(0xffffff, 2.4);
    sun.position.set(0.5, 1, 0.35);
    scene.add(sun);
    shadow = createShadow(mod);
    scene.add(shadow.object);
    fx = createEffects(mod, scene);
    applySun();
    rebuild();
    rebuildWings();
    map.triggerRepaint();
  };

  return {
    id,
    type: 'custom',
    // '3d' so the map's depth buffer is shared with the model.
    renderingMode: '3d',

    onAdd(m: MapLibreMap, context: WebGL2RenderingContext) {
      map = m;
      gl = context;
      gone = false;
      start().catch(err => console.error('[plane-3d] could not start three.js:', err instanceof Error ? err.message : err));
    },

    onRemove() {
      gone = true;
      clear();
      wings.forEach(dropWing);
      fx?.dispose();
      fx = null;
      requested = '';
      token += 1;
      shadow?.dispose();
      shadow = null;
      environment?.dispose();
      environment = null;
      environmentTried = false;
      // The context belongs to the map: free three.js's resources, not the context.
      renderer?.dispose();
      renderer = null;
      scene = null;
      camera = null;
      place = null;
      scaling = null;
      swap = null;
      full = null;
      inverse = null;
      eye = null;
      sky = null;
      sun = null;
      three = null;
      gl = null;
      map = null;
    },

    setModel(next, visibleNow = true) {
      entry = next;
      show = visibleNow;
      rebuild();
      rebuildWings();
      map?.triggerRepaint();
    },

    setEscorts(next) {
      wingDraws = next ?? [];
      rebuildWings();
      map?.triggerRepaint();
    },

    setEffects(on) {
      effectsOn = on;
      if (!on) fx?.clearTrails();
      map?.triggerRepaint();
    },

    setSun(next) {
      light = next;
      applySun();
      map?.triggerRepaint();
    },

    setPose(next) {
      pose = next;
      map?.triggerRepaint();
    },

    setAttitude(next) {
      attitude = next;
    },

    setVisible(next) {
      visible = next;
      map?.triggerRepaint();
    },

    restHeightM() {
      return size?.restM ?? 0;
    },

    render(_context: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput) {
      if (!three || !renderer || !scene || !camera || !place || !scaling || !swap || !full || !inverse || !eye || !current || !pose || !gl) return;
      const proj = args?.defaultProjectionData;
      const single: ArrayLike<number> | undefined = proj?.fallbackMatrix ?? proj?.mainMatrix;
      const double = (args as unknown as { modelViewProjectionMatrix?: ArrayLike<number> } | undefined)
        ?.modelViewProjectionMatrix;
      const matrix = double && single && agree(double, single) ? double : single;
      if (!matrix) return;

      const at = MercatorCoordinate.fromLngLat({ lng: pose.lng, lat: pose.lat }, Math.max(pose.altM, 0));
      const s = at.meterInMercatorCoordinateUnits() * MODEL_SCALE;
      place.makeTranslation(at.x, at.y, at.z).multiply(scaling.makeScale(s, s, s)).multiply(swap);
      full.fromArray(matrix as number[]).multiply(place);
      // Where the camera is in the scene: the one point the matrix sends to nowhere on screen.
      eye.set(0, 0, 1, 0).applyMatrix4(inverse.copy(full).invert());
      if (Math.abs(eye.w) > 1e-20) camera.position.set(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w);
      else camera.position.set(0, 0, 0);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      // Projection times view is still the map's matrix, so everything lands where it did.
      camera.projectionMatrix.copy(full).multiply(camera.matrixWorld);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

      // Heading turns the model about the vertical; then it pitches about its wings and rolls about its nose.
      // A right bank is the right wing down, which is a turn of the model about +X.
      const yaw = yawForHeading(pose.headingDeg);
      current.object.visible = visible;
      current.object.rotation.set(attitude.rollDeg * DEG, yaw, attitude.pitchDeg * DEG, 'YZX');
      navLights?.update(performance.now());

      const above = Math.max(0, pose.altM - attitude.groundM);
      shadow?.update({
        yaw,
        spanScene: size?.spanScene || 30,
        heightM: above,
        sunAz: light?.azimuthDeg ?? 0,
        sunEl: light?.elevationDeg ?? 45,
      });

      // The escorts fly with the lead: its heading, bank and pitch, at their places beside and behind it.
      // The scene is in the lead's model metres (MODEL_SCALE of them to a metre on the map), east, up, south.
      for (let i = 0; i < wings.length; i++) {
        const w = wings[i];
        const d = wingDraws[i];
        if (!w.built || !d) {
          w.shadow?.hide();
          continue;
        }
        const o = w.built.object;
        o.visible = true;
        o.position.set(d.eastM / MODEL_SCALE, d.upM / MODEL_SCALE, -d.northM / MODEL_SCALE);
        const wingYaw = yawForHeading(pose.headingDeg + (d.headingDeg ?? 0));
        o.rotation.set((attitude.rollDeg + (d.bankDeg ?? 0)) * DEG, wingYaw, (attitude.pitchDeg + (d.pitchDeg ?? 0)) * DEG, 'YZX');
        if (w.shadow) {
          w.shadow.update({
            yaw: wingYaw,
            spanScene: w.size?.spanScene || 30,
            heightM: above + d.upM,
            sunAz: light?.azimuthDeg ?? 0,
            sunEl: light?.elevationDeg ?? 45,
          });
          // The shadow is worked out under the lead: slide it to lie under this escort.
          if (w.shadow.object.visible) {
            w.shadow.object.position.x += d.eastM / MODEL_SCALE;
            w.shadow.object.position.y += d.upM / MODEL_SCALE;
            w.shadow.object.position.z -= d.northM / MODEL_SCALE;
          }
        }
      }

      // Contrails behind every engine, and the afterburners' glow: for the escort mission only.
      if (fx) {
        const nowMs = performance.now();
        if (leadGlow) leadGlow.group.visible = effectsOn;
        for (const w of wings) if (w.glow) w.glow.group.visible = effectsOn;
        if (effectsOn) {
          fx.face(full);
          leadGlow?.setThrust(0.25, nowMs / 1000);
          const planes = [{ key: 'lead', object: current.object, emitters: leadEmit, lengthM: leadLengthM }];
          wings.forEach((w, i) => {
            if (!w.built || !wingDraws[i]) return;
            w.glow?.setThrust(wingDraws[i].thrust ?? 0.25, nowMs / 1000);
            planes.push({ key: `wing${i}`, object: w.built.object, emitters: w.emit, lengthM: w.lengthM });
          });
          fx.trails({
            at,
            s: at.meterInMercatorCoordinateUnits() * MODEL_SCALE,
            nowMs,
            altM: pose.altM,
            ambient: light?.ambient ?? 1,
            sunPower: light?.power ?? 1,
            color: light?.color ?? '#ffffff',
            planes,
          });
        }
      }

      renderer.resetState();
      // Made once, here rather than at start, because the map expects its GL state to change here.
      if (!environmentTried) {
        environmentTried = true;
        try {
          environment = createEnvironment(three, renderer);
          scene.environment = environment.texture;
          scene.environmentIntensity = ENV_INTENSITY;
          applySun();
        } catch (err) {
          console.warn('[plane-3d] no reflections', err instanceof Error ? err.message : err);
        }
        renderer.resetState();
      }
      // The canvas may have been resized or rescaled since three.js last looked.
      renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      renderer.resetState();
      renderer.render(scene, camera);
      renderer.resetState();
    },
  };
}
