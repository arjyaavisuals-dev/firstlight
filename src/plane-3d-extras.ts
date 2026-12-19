// What makes the drawn plane look like a plane in the dark and on the ground: its navigation
// lights, strobes, beacon and landing lights, and the soft shadow it casts on the ground.
// Both are found from the model itself, so they fit whichever one is drawn.
import type * as ThreeNS from 'three';
import { MODEL_SCALE } from './plane-3d-camera';

type Three = typeof ThreeNS;

export type Lights = {
  /** How far the model's lowest point is below its middle, in metres as drawn (MODEL_SCALE included). */
  restM: number;
  /** The model's wingspan, in scene units. */
  spanScene: number;
  /** `timeS` drives the flashing; `night` is 0 by day and 1 in the dark; `low` turns the landing lights on. */
  update(timeS: number, night: number, low: boolean): void;
  dispose(): void;
};

const NONE: Lights = { restM: 0, spanScene: 0, update() {}, dispose() {} };

/** Scanning every vertex of a large model for its wingtips is slow; this many is plenty. */
const MAX_SCAN = 400_000;

const RED = 0xff2a1a;
const GREEN = 0x19ff6a;
const WHITE = 0xfff6e0;

/**
 * Navigation lights on a model whose nose points along +X with +Y up: red on the left wingtip,
 * green on the right, white at the tail, white strobes on the wingtips, a red beacon on top and
 * two landing lights at the nose. They are children of the model, so they bank and turn with it.
 */
export function addNavLights(THREE: Three, object: ThreeNS.Object3D): Lights {
  object.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(object.matrixWorld).invert();
  const toLocal = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  const starboard = new THREE.Vector3();
  const port = new THREE.Vector3();
  const tail = new THREE.Vector3();
  let maxZ = -Infinity;
  let minZ = Infinity;
  let minX = Infinity;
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
      if (v.z > maxZ) {
        maxZ = v.z;
        starboard.copy(v);
      }
      if (v.z < minZ) {
        minZ = v.z;
        port.copy(v);
      }
      if (v.x < minX) {
        minX = v.x;
        tail.copy(v);
      }
    }
  });
  if (box.isEmpty()) return NONE;

  const scale = object.scale.x || 1;
  const lengthW = (box.max.x - box.min.x) * scale;
  const spanW = (maxZ - minZ) * scale;

  // The top of the fuselage: a ray dropped on the model from above its middle.
  let beaconY = box.max.y * 0.3;
  try {
    const from = object.localToWorld(new THREE.Vector3(0, box.max.y + 1, 0));
    const down = object.localToWorld(new THREE.Vector3(0, box.max.y, 0)).sub(from).normalize();
    const hit = new THREE.Raycaster(from, down).intersectObject(object, true)[0];
    if (hit) beaconY = object.worldToLocal(hit.point.clone()).y;
  } catch {
    /* keep the guess */
  }

  const sphere = new THREE.SphereGeometry(1, 10, 8);
  const materials: ThreeNS.Material[] = [];
  const groups: ThreeNS.Object3D[] = [];
  const make = (color: number, at: ThreeNS.Vector3, sizeW: number, halo: number): ThreeNS.Object3D => {
    const solid = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    const glow = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    materials.push(solid, glow);
    const r = sizeW / scale;
    const core = new THREE.Mesh(sphere, solid);
    core.scale.setScalar(r);
    const aura = new THREE.Mesh(sphere, glow);
    aura.scale.setScalar(r * halo);
    const g = new THREE.Group();
    g.position.copy(at);
    g.add(core, aura);
    object.add(g);
    groups.push(g);
    return g;
  };

  const small = lengthW * 0.0032;
  const big = lengthW * 0.0042;
  make(RED, port, small, 4.5);
  make(GREEN, starboard, small, 4.5);
  make(WHITE, tail, small, 4.5);
  const strobes = [make(WHITE, port, big, 7), make(WHITE, starboard, big, 7)];
  const beacon = make(RED, new THREE.Vector3(0, beaconY, 0), big, 6);
  const noseX = box.max.x * 0.7;
  const gearY = box.min.y * 0.55;
  const landing = [
    make(WHITE, new THREE.Vector3(noseX, gearY, spanW * 0.02 / scale), big, 8),
    make(WHITE, new THREE.Vector3(noseX, gearY, -spanW * 0.02 / scale), big, 8),
  ];

  return {
    restM: -box.min.y * scale * MODEL_SCALE,
    spanScene: spanW,
    update(timeS, _night, low) {
      // Two quick flashes, then a pause, as on an airliner.
      const p = timeS % 1.25;
      const flash = p < 0.06 || (p > 0.16 && p < 0.22);
      for (const s of strobes) s.visible = flash;
      beacon.visible = timeS % 1.1 < 0.45;
      for (const l of landing) l.visible = low;
    },
    dispose() {
      for (const g of groups) object.remove(g);
      sphere.dispose();
      for (const m of materials) m.dispose();
    },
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
