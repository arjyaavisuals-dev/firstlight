// What the aircraft's paint, metal and glass reflect in the 3D view: a simple sky-to-ground
// gradient, filtered once by three.js (PMREM) when the layer starts. Nothing is redrawn per frame.
import type * as ThreeNS from 'three';

const SKY = 0x2f7fe8;
const HORIZON = 0xcfe0f5;
const GROUND = 0x6b6350;

/** The filtered environment. The caller sets its texture on the scene and disposes of the target. */
export function createEnvironment(THREE: typeof ThreeNS, renderer: ThreeNS.WebGLRenderer): ThreeNS.WebGLRenderTarget {
  const geometry = new THREE.SphereGeometry(10, 32, 16);
  const sky = new THREE.Color(SKY);
  const horizon = new THREE.Color(HORIZON);
  const ground = new THREE.Color(GROUND);
  const color = new THREE.Color();
  const at = geometry.getAttribute('position');
  const colors = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    const up = at.getY(i) / 10;
    // The sky deepens gently overhead; the ground takes over quickly below the horizon.
    if (up >= 0) color.copy(horizon).lerp(sky, Math.sqrt(up));
    else color.copy(horizon).lerp(ground, Math.min(1, -up * 5));
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0.04);
  pmrem.dispose();
  geometry.dispose();
  material.dispose();
  return target;
}
