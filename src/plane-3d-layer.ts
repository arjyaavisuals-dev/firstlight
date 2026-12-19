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
// The mercator matrix is exact only on the mercator projection, which is why plane-3d.ts
// switches the map from globe to mercator while the 3D view is open.
//
// Precision: the matrix maps mercator units (0..1 across the whole world) to the screen, so at
// the zoom of the chase camera its entries are in the millions, and a 32-bit float can only say
// them to within a pixel or more. The model would then shiver on screen as the camera moves.
// MapLibre also hands over the same matrix in 64 bits (modelViewProjectionMatrix); this uses
// that one when it agrees with the 32-bit one, and the 32-bit one otherwise.
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { MercatorCoordinate } from 'maplibre-gl';
import type * as ThreeNS from 'three';
import { MODEL_SCALE, yawForHeading, type Pose } from './plane-3d-camera';
import { buildModel, type Built, type ModelEntry } from './plane-3d-models';

export interface PlaneLayer extends CustomLayerInterface {
  /** Which model to draw: null draws the placeholder. `show` false draws nothing. */
  setModel(entry: ModelEntry | null, show?: boolean): void;
  /** Where the plane is and which way it points; null draws none. */
  setPose(pose: Pose | null): void;
  /** The sun's place in the sky and the light it gives, so the model is lit as the ground is. */
  setSun(sun: { azimuthDeg: number; elevationDeg: number; color: string; power: number; ambient: number }): void;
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
  let current: Built | null = null;
  let entry: ModelEntry | null = null;
  let show = false;
  /** What the last rebuild was for, so a repeat request changes nothing. */
  let requested = '';
  let token = 0;
  let pose: Pose | null = null;
  let gone = true;
  let sky: ThreeNS.HemisphereLight | null = null;
  let sun: ThreeNS.DirectionalLight | null = null;
  let light: { azimuthDeg: number; elevationDeg: number; color: string; power: number; ambient: number } | null = null;

  const applySun = () => {
    if (!light || !sun || !sky) return;
    const az = (light.azimuthDeg * Math.PI) / 180;
    const el = (Math.max(light.elevationDeg, 2) * Math.PI) / 180;
    // Scene frame: east, up, south.
    sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    sun.color.set(light.color);
    sun.intensity = light.power;
    sky.color.set(light.color);
    sky.intensity = light.ambient;
  };

  const clear = () => {
    if (current && scene) scene.remove(current.object);
    current?.dispose();
    current = null;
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
      // The projection is not a camera three.js understands, so its own culling would guess wrong.
      built.object.traverse(o => {
        o.frustumCulled = false;
      });
      scene.add(built.object);
      current = built;
      map?.triggerRepaint();
    });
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
      import('three')
        .then(mod => {
          if (gone || !map || !gl) return;
          three = mod;
          renderer = new mod.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
          renderer.autoClear = false;
          scene = new mod.Scene();
          camera = new mod.PerspectiveCamera();
          place = new mod.Matrix4();
          scaling = new mod.Matrix4();
          // Scene (east, up, south) onto mercator (east, south, up).
          swap = new mod.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
          sky = new mod.HemisphereLight(0xdde8ff, 0x2a3340, 1.5);
          scene.add(sky);
          sun = new mod.DirectionalLight(0xffffff, 2.4);
          sun.position.set(0.5, 1, 0.35);
          scene.add(sun);
          applySun();
          rebuild();
          map.triggerRepaint();
        })
        .catch(err => console.error('[plane-3d] could not start three.js:', err instanceof Error ? err.message : err));
    },

    onRemove() {
      gone = true;
      clear();
      requested = '';
      token += 1;
      // The context belongs to the map: free three.js's resources, not the context.
      renderer?.dispose();
      renderer = null;
      scene = null;
      camera = null;
      place = null;
      scaling = null;
      swap = null;
      sky = null;
      sun = null;
      three = null;
      gl = null;
      map = null;
    },

    setModel(next, visible = true) {
      entry = next;
      show = visible;
      rebuild();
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

    render(_context: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput) {
      if (!three || !renderer || !scene || !camera || !place || !scaling || !swap || !current || !pose || !gl) return;
      const proj = args?.defaultProjectionData;
      const single: ArrayLike<number> | undefined = proj?.fallbackMatrix ?? proj?.mainMatrix;
      const double = (args as unknown as { modelViewProjectionMatrix?: ArrayLike<number> } | undefined)
        ?.modelViewProjectionMatrix;
      const matrix = double && single && agree(double, single) ? double : single;
      if (!matrix) return;

      const at = MercatorCoordinate.fromLngLat({ lng: pose.lng, lat: pose.lat }, Math.max(pose.altM, 0));
      const s = at.meterInMercatorCoordinateUnits() * MODEL_SCALE;
      place.makeTranslation(at.x, at.y, at.z).multiply(scaling.makeScale(s, s, s)).multiply(swap);
      camera.projectionMatrix.fromArray(matrix as number[]).multiply(place);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

      current.object.rotation.y = yawForHeading(pose.headingDeg);

      // The canvas may have been resized or rescaled since three.js last looked.
      renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      renderer.resetState();
      renderer.render(scene, camera);
      renderer.resetState();
    },
  };
}
