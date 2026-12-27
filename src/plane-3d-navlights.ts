// Navigation lights on the aircraft: red on the left wingtip, green on the right, white on the
// tail, and a white anti-collision strobe on top of the fuselage. Four glowing sprites, placed
// from the model's own shape.
import type * as ThreeNS from 'three';

/** One double flash in every period, ms. */
const PERIOD_MS = 1200;
const FLASH_MS = 70;

export type NavLights = { update: (nowMs: number) => void; dispose: () => void };

function glowTexture(THREE: typeof ThreeNS): ThreeNS.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const g = canvas.getContext('2d')!;
  const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, 'rgba(255,255,255,1)');
  fade.addColorStop(0.2, 'rgba(255,255,255,0.85)');
  fade.addColorStop(0.5, 'rgba(255,255,255,0.22)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Put the lights on a built model (nose +X, up +Y, right wing +Z, centred). The model must not be
 * turned yet: call this before it is first drawn.
 */
export function createNavLights(THREE: typeof ThreeNS, model: ThreeNS.Object3D): NavLights {
  // Santa carries no aircraft lights; what he has is a gallop, run from the same per-frame call.
  if (model.userData.santa) {
    const move = model.userData.update as (elapsedSeconds: number) => void;
    return { update: nowMs => move(nowMs / 1000), dispose: () => {} };
  }
  model.updateMatrixWorld(true);
  const toModel = model.matrixWorld.clone().invert();
  const points: ThreeNS.Vector3[] = [];
  const box = new THREE.Box3();
  model.traverse(o => {
    const mesh = o as ThreeNS.Mesh;
    if (!mesh.isMesh) return;
    const count = mesh.geometry.getAttribute('position')?.count ?? 0;
    for (let i = 0; i < count; i++) {
      const p = mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld).applyMatrix4(toModel);
      points.push(p);
      box.expandByPoint(p);
    }
  });
  if (!points.length) return { update: () => {}, dispose: () => {} };
  const length = box.max.x - box.min.x;
  const span = box.max.z - box.min.z;

  /** The point that scores highest among those that pass. */
  const furthest = (score: (p: ThreeNS.Vector3) => number, pass: (p: ThreeNS.Vector3) => boolean = () => true) => {
    let best: ThreeNS.Vector3 | null = null;
    for (const p of points) if (pass(p) && (!best || score(p) > score(best))) best = p;
    return (best ?? points[0]).clone();
  };
  const onCentreLine = (p: ThreeNS.Vector3) => Math.abs(p.z) < span * 0.04;

  const texture = glowTexture(THREE);
  const materials: ThreeNS.SpriteMaterial[] = [];
  const sprites: ThreeNS.Sprite[] = [];
  const add = (color: number, at: ThreeNS.Vector3, size: number) => {
    const material = new THREE.SpriteMaterial({
      map: texture, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(at);
    sprite.scale.setScalar(length * size);
    sprite.frustumCulled = false;
    materials.push(material);
    sprites.push(sprite);
    model.add(sprite);
    return sprite;
  };

  add(0xff2020, furthest(p => -p.z), 0.05); // left wingtip
  add(0x20ff50, furthest(p => p.z), 0.05); // right wingtip
  add(0xffffff, furthest(p => -p.x, onCentreLine), 0.04); // tail
  const top = furthest(p => p.y, p => onCentreLine(p) && Math.abs(p.x) < length * 0.12);
  top.y += length * 0.008;
  const strobe = add(0xffffff, top, 0.11);

  // Someone who has asked for less motion gets no flashing.
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  strobe.visible = false;

  return {
    update(nowMs) {
      const t = nowMs % PERIOD_MS;
      strobe.visible = !still && (t < FLASH_MS || (t > 2 * FLASH_MS && t < 3 * FLASH_MS));
    },
    dispose() {
      sprites.forEach(s => s.removeFromParent());
      materials.forEach(m => m.dispose());
      texture.dispose();
    },
  };
}
