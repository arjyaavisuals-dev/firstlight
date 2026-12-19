// What the drawn plane needs beyond its own model: its size, measured from the model itself so it
// fits whichever one is drawn, and the soft shadow it casts on the ground.
//
// The plane is drawn as the model alone. Nothing is painted onto it: the navigation lights, strobes,
// beacon and landing lights (glowing spheres, and halos blended over the model) that used to be added
// here lowered the model's quality, so they are gone.
import type * as ThreeNS from 'three';
import { MODEL_SCALE } from './plane-3d-camera';

type Three = typeof ThreeNS;

export type Lights = {
  /** How far the model's lowest point is below its middle, in metres as drawn (MODEL_SCALE included). */
  restM: number;
  /** The model's wingspan, in scene units. */
  spanScene: number;
  /** Kept so the layer's frame loop is unchanged; there is nothing to animate any more. */
  update(timeS: number, night: number, low: boolean): void;
  dispose(): void;
};

const NONE: Lights = { restM: 0, spanScene: 0, update() {}, dispose() {} };

/** Scanning every vertex of a large model for its extent is slow; this many is plenty. */
const MAX_SCAN = 400_000;

/**
 * Measures a model whose nose points along +X with +Y up: how far its lowest point is below its
 * middle and how wide its wings are. Adds nothing to the model. (The name is the old one, so the
 * layer that calls it did not have to change.)
 */
export function addNavLights(THREE: Three, object: ThreeNS.Object3D): Lights {
  object.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(object.matrixWorld).invert();
  const toLocal = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  let maxZ = -Infinity;
  let minZ = Infinity;
  object.traverse(o => {
    const mesh = o as ThreeNS.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute('position');
    if (!pos) return;
    toLocal.multiplyMatrices(inverse, mesh.matrixWorld);
    const stride = Math.max(1, Math.ceil(pos.count / MAX_SCAN));
    for (let i = 0; i < pos.count; i += stride) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
      box.expandByPoint(v);
      if (v.z > maxZ) maxZ = v.z;
      if (v.z < minZ) minZ = v.z;
    }
  });
  if (box.isEmpty()) return NONE;

  const scale = object.scale.x || 1;
  const spanW = (maxZ - minZ) * scale;

  return {
    restM: -box.min.y * scale * MODEL_SCALE,
    spanScene: spanW,
    update() {},
    dispose() {},
  };
}

// ── The shadow on the ground ────────────────────────────────────────────────────────────

/** The same airliner outline the panel draws, nose up, in a 100-unit box. */
const GLYPH =
  'M0,-42 C 3.8,-40 4.6,-34 4.6,-26 L 4.6,-14 L 32,4 L 34,6 L 34,10 L 31.4,9.2 L 4.6,2.4 ' +
  'L 4.2,20 L 14,28 L 14,32 L 0,28.6 L -14,32 L -14,28 L -4.2,20 ' +
  'L -4.6,2.4 L -31.4,9.2 L -34,10 L -34,6 L -32,4 L -4.6,-14 L -4.6,-26 C -4.6,-34 -3.8,-40 0,-42 Z';

/** The glyph is this wide, as a share of the texture. */
const GLYPH_SHARE = 0.68;
const SHADOW_LIFT_M = 2.5;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export type Shadow = {
  object: ThreeNS.Mesh;
  /**
   * `heightM` is how far the plane is above the ground; `sunAz` and `sunEl` say where the light
   * comes from. The shadow lies on the ground below the plane, away from the sun, and fades as
   * the plane climbs or the sun goes down.
   */
  update(o: { yaw: number; spanScene: number; heightM: number; sunAz: number; sunEl: number }): void;
  hide(): void;
  dispose(): void;
};

export function createShadow(THREE: Three): Shadow {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Only the soft shadow of the shape is wanted, so the shape is drawn off to one side and
    // its shadow (which a transform does not move) lands in the middle.
    ctx.shadowColor = 'rgba(0,0,0,1)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetX = 1000;
    ctx.translate(128 - 1000, 128 + 12);
    ctx.scale(2.4, 2.4);
    ctx.fillStyle = '#000';
    ctx.fill(new Path2D(GLYPH));
  }
  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    color: 0x000000,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  });
  // Lying flat, with the glyph's nose along -Z.
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;

  return {
    object: mesh,
    update({ yaw, spanScene, heightM, sunAz, sunEl }) {
      const h = Math.max(0, heightM);
      const strength = clamp01((sunEl - 1.5) / 10) * (1 - clamp01(h / 9000));
      if (strength <= 0.01 || spanScene <= 0) {
        mesh.visible = false;
        return;
      }
      // The shadow falls away from the sun, further the lower the sun and the higher the plane.
      const reach = Math.min(20_000, h / Math.tan((Math.max(sunEl, 8) * Math.PI) / 180));
      const away = ((sunAz + 180) * Math.PI) / 180;
      mesh.position.set(
        (Math.sin(away) * reach) / MODEL_SCALE,
        -Math.max(0, h - SHADOW_LIFT_M) / MODEL_SCALE,
        (-Math.cos(away) * reach) / MODEL_SCALE,
      );
      // Nose along -Z in the texture, +X in the scene: a quarter turn, then the heading.
      mesh.rotation.y = yaw - Math.PI / 2;
      // A shadow spreads and softens with height.
      const size = (spanScene / GLYPH_SHARE) * (1 + h / 5000);
      mesh.scale.set(size, 1, size);
      material.opacity = 0.5 * strength * (1 / (1 + h / 2500));
      mesh.visible = true;
    },
    hide() {
      mesh.visible = false;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
