// What the escort planes leave and give off, drawn with three.js: the contrails behind their engines
// and the glow at the nozzles of those with an afterburner. The shapes and timing are worked out in
// contrail.ts and engines.ts; this file only turns them into meshes.
//
// The map's projection is not a camera three.js knows, so nothing here relies on three.js's own
// notion of a perspective camera: its sprites, which size themselves by it, are not used. The glow's
// disc is placed by a small shader that is told which way the screen's right and up are in the scene.
import type * as ThreeNS from 'three';
import {
  RIBBON_CAP, altitudeFactor, emit, fillRibbons, indexCount, litBy, newRibbonBuffers,
  newTrail, ribbonIndices, type Trail, type V3, type RibbonBuffers,
} from './contrail';
import { enginesFor, type Engine, type Vec3 } from './engines';
import { MODEL_SCALE } from './plane-3d-camera';
import type { ModelEntry } from './plane-3d-models';

type Three = typeof ThreeNS;

// ── Shaders ─────────────────────────────────────────────────────────────────────────────────

export const TRAIL_VERTEX = /* glsl */ `
attribute float aU;
attribute float aV;
attribute float aAlpha;
attribute float aShade;
varying float vU;
varying float vV;
varying float vAlpha;
varying float vShade;
void main() {
  vU = aU;
  vV = aV;
  vAlpha = aAlpha;
  vShade = aShade;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const TRAIL_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uSeed;
varying float vU;
varying float vV;
varying float vAlpha;
varying float vShade;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  // Soft across, so a ribbon reads as a puff of vapour, not a strip.
  float body = pow(clamp(1.0 - abs(vU), 0.0, 1.0), 1.4);
  // Ragged along it: vapour is lumpy, and the lumps travel with the trail.
  float n = noise(vec2(vV * 0.9 + uSeed, vU * 2.5)) * 0.6 + noise(vec2(vV * 2.3 - uSeed, vU * 5.0)) * 0.4;
  float a = vAlpha * body * mix(0.5, 1.0, n) * uOpacity;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor * vShade, a);
}`;

export const GLOW_VERTEX = /* glsl */ `
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 center = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec2 q = (uv - 0.5) * uSize;
  gl_Position = projectionMatrix * viewMatrix * vec4(center + uRight * q.x + uUp * q.y, 1.0);
}`;

export const GLOW_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  if (d > 1.0) discard;
  float halo = exp(-d * d * 4.0);
  float core = exp(-d * d * 18.0);
  gl_FragColor = vec4(uColor * halo + vec3(1.0, 0.95, 0.85) * core, halo * uOpacity);
}`;

// ── Glow ────────────────────────────────────────────────────────────────────────────────────

/** The glow at a model's nozzles. Its group goes on the model's object; call setThrust every frame. */
export interface Glow {
  group: ThreeNS.Group;
  /** `thrust` 0 (idling) to 1 (full afterburner); `timeS` is any steadily rising time, for the flicker. */
  setThrust(thrust: number, timeS: number): void;
  dispose(): void;
}

/** The flame, drawn on a quad along the exhaust: white-hot at the nozzle, orange, then red and gone, with shock diamonds. */
function flameTexture(THREE: Three): ThreeNS.DataTexture {
  const W = 256;
  const H = 64;
  const data = new Uint8Array(W * H * 4);
  for (let x = 0; x < W; x++) {
    // The quad is stretched from its tail (u = 0) to the nozzle (u = 1): t is the distance from the nozzle.
    const t = 1 - x / (W - 1);
    const halfWidth = 0.95 - 0.6 * t;
    const fade = Math.pow(1 - t, 1.3);
    const diamonds = Math.pow(Math.max(0, Math.cos(t * Math.PI * 9)), 6) * (1 - t);
    for (let y = 0; y < H; y++) {
      const v = (y / (H - 1)) * 2 - 1;
      const r = Math.abs(v) / halfWidth;
      const i = (y * W + x) * 4;
      if (r >= 1) continue;
      const radial = Math.pow(1 - r * r, 1.5);
      const hot = Math.exp(-r * r * 6);
      const a = Math.min(1, radial * fade * (0.75 + 0.5 * diamonds * hot));
      data[i] = 255;
      data[i + 1] = Math.round(255 * Math.min(1, 0.95 - 0.6 * t));
      data[i + 2] = Math.round(255 * Math.min(1, Math.max(0, 0.8 - 0.72 * t + 0.3 * hot * (1 - t))));
      data[i + 3] = Math.round(255 * a);
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export interface Effects {
  /** A glow for a model with an afterburner, or null for one without (and for no model). */
  glow(entry: ModelEntry | null): Glow | null;
  /** Point the glow's discs at the camera: call each frame with the camera's projection. */
  face(projection: ThreeNS.Matrix4): void;
  /** Lay and draw the planes' contrails. `at` is the scene's origin in map units and `s` the map units to a scene unit. */
  trails(o: {
    at: V3;
    s: number;
    nowMs: number;
    altM: number;
    ambient: number;
    sunPower: number;
    color: string;
    planes: readonly PlaneTrails[];
  }): void;
  /** Take away every contrail (the effects were switched off, or the flight began again). */
  clearTrails(): void;
  dispose(): void;
}

/** A plane that leaves contrails: its object (in the scene, turned as drawn), where its engines trail from, and its size. */
export type PlaneTrails = { key: string; object: ThreeNS.Object3D; emitters: readonly Vec3[]; lengthM: number };

type TrailMesh = {
  trail: Trail;
  mesh: ThreeNS.Mesh;
  geometry: ThreeNS.BufferGeometry;
  material: ThreeNS.ShaderMaterial;
  buffers: RibbonBuffers;
  pts: V3[];
  cum: Float64Array;
  age: Float64Array;
};

export function createEffects(THREE: Three, scene: ThreeNS.Scene): Effects {
  const flame = flameTexture(THREE);
  const flameGeometry = new THREE.PlaneGeometry(1, 1);
  // The quad grows backward from the nozzle (the nose is +x), so its right edge is the nozzle.
  flameGeometry.translate(-0.5, 0, 0);
  const discGeometry = new THREE.PlaneGeometry(1, 1);
  const shared = { right: { value: new THREE.Vector3(1, 0, 0) }, up: { value: new THREE.Vector3(0, 1, 0) } };
  const glows = new Set<Glow>();

  const group = new THREE.Group();
  group.frustumCulled = false;
  scene.add(group);
  const trailsByKey = new Map<string, TrailMesh[]>();
  const tmp = new THREE.Vector3();
  const color = new THREE.Color();
  const sunColor = new THREE.Color();

  const makeTrailMesh = (): TrailMesh => {
    const buffers = newRibbonBuffers();
    const geometry = new THREE.BufferGeometry();
    const attribute = (a: Float32Array, size: number) => new THREE.BufferAttribute(a, size).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', attribute(buffers.position, 3));
    geometry.setAttribute('aU', attribute(buffers.u, 1));
    geometry.setAttribute('aV', attribute(buffers.v, 1));
    geometry.setAttribute('aAlpha', attribute(buffers.alpha, 1));
    geometry.setAttribute('aShade', attribute(buffers.shade, 1));
    geometry.setIndex(new THREE.BufferAttribute(ribbonIndices(), 1));
    geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      vertexShader: TRAIL_VERTEX,
      fragmentShader: TRAIL_FRAGMENT,
      uniforms: { uColor: { value: new THREE.Color(1, 1, 1) }, uOpacity: { value: 0.5 }, uSeed: { value: Math.random() * 100 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    group.add(mesh);
    return {
      trail: newTrail(),
      mesh,
      geometry,
      material,
      buffers,
      pts: Array.from({ length: RIBBON_CAP }, () => ({ x: 0, y: 0, z: 0 })),
      cum: new Float64Array(RIBBON_CAP),
      age: new Float64Array(RIBBON_CAP),
    };
  };

  const disposeTrailMesh = (t: TrailMesh) => {
    group.remove(t.mesh);
    t.geometry.dispose();
    t.material.dispose();
  };

  return {
    glow(entry) {
      if (!entry?.burner) return null;
      const engines: Engine[] = enginesFor(entry, entry.lengthM);
      const holder = new THREE.Group();
      type Nozzle = { r: number; core: ThreeNS.ShaderMaterial; flames: ThreeNS.Mesh[]; flameMaterial: ThreeNS.MeshBasicMaterial; disc: ThreeNS.Mesh };
      const nozzles: Nozzle[] = engines.map(e => {
        const at = new THREE.Group();
        at.position.set(e.x, e.y, e.z);
        const core = new THREE.ShaderMaterial({
          vertexShader: GLOW_VERTEX,
          fragmentShader: GLOW_FRAGMENT,
          uniforms: { uRight: shared.right, uUp: shared.up, uSize: { value: e.r * 4 }, uColor: { value: new THREE.Color(1, 0.5, 0.18) }, uOpacity: { value: 0 } },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const disc = new THREE.Mesh(discGeometry, core);
        disc.frustumCulled = false;
        const flameMaterial = new THREE.MeshBasicMaterial({
          map: flame,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          toneMapped: false,
          fog: false,
        });
        // Two quads at right angles, so the flame has body from the side and from above.
        const flames = [0, Math.PI / 2].map(roll => {
          const m = new THREE.Mesh(flameGeometry, flameMaterial);
          m.rotation.x = roll;
          m.frustumCulled = false;
          return m;
        });
        at.add(disc, ...flames);
        holder.add(at);
        return { r: e.r, core, flames, flameMaterial, disc };
      });
      const glow: Glow = {
        group: holder,
        setThrust(thrust, timeS) {
          const th = Math.min(1, Math.max(0, Number.isFinite(thrust) ? thrust : 0));
          // At idle the nozzle only glows dull red; the afterburner lights it white-hot and throws a long flame.
          const level = 0.12 + 0.88 * th;
          nozzles.forEach((n, i) => {
            const flicker = 1 + 0.08 * Math.sin(timeS * 47 + i * 1.7) + 0.05 * Math.sin(timeS * 113 + i * 3.1);
            const heat = Math.pow(level, 1.5);
            const length = n.r * (0.8 + 12 * heat) * flicker;
            for (const f of n.flames) f.scale.set(length, n.r * 2.6, 1);
            n.flameMaterial.opacity = Math.min(1, Math.pow(level, 1.3) * 0.95 * flicker);
            n.core.uniforms.uOpacity.value = Math.min(1, (0.25 + 0.75 * level) * flicker);
            n.core.uniforms.uSize.value = n.r * (3 + 3 * level) * flicker;
            (n.core.uniforms.uColor.value as ThreeNS.Color).setRGB(1, 0.42 + 0.4 * level, 0.15 + 0.45 * level);
          });
        },
        dispose() {
          holder.removeFromParent();
          nozzles.forEach(n => {
            n.core.dispose();
            n.flameMaterial.dispose();
          });
          glows.delete(glow);
        },
      };
      glows.add(glow);
      glow.setThrust(0, 0);
      return glow;
    },

    face(projection) {
      // The projection's first two rows are the screen's right and up, in the scene's own directions.
      const e = projection.elements;
      shared.right.value.set(e[0], e[4], e[8]).normalize();
      shared.up.value.set(e[1], e[5], e[9]).normalize();
    },

    trails(o) {
      const metresPerUnit = MODEL_SCALE / o.s;
      const lit = litBy(o.ambient, o.sunPower);
      sunColor.set(o.color);
      // The vapour takes the sun's colour a little, and the sun's brightness.
      color.setRGB(1, 1, 1).lerp(sunColor, 0.45).multiplyScalar(lit);
      const altFactor = altitudeFactor(o.altM);
      const live = new Set<string>();
      for (const plane of o.planes) {
        live.add(plane.key);
        let list = trailsByKey.get(plane.key);
        if (!list) {
          list = [];
          trailsByKey.set(plane.key, list);
        }
        while (list.length < plane.emitters.length) list.push(makeTrailMesh());
        while (list.length > plane.emitters.length) disposeTrailMesh(list.pop()!);
        const drawn = plane.lengthM * MODEL_SCALE;
        plane.emitters.forEach((local, i) => {
          const t = list![i];
          // Where this engine is now: its place on the model, turned as the model is, in scene units.
          tmp.set(local[0], local[1], local[2]).applyEuler(plane.object.rotation).add(plane.object.position);
          // Map units: the scene's x is east, its y up and its z south; the map's y is south and its z up.
          emit(t.trail, { x: o.at.x + tmp.x * o.s, y: o.at.y + tmp.z * o.s, z: o.at.z + tmp.y * o.s }, o.nowMs, metresPerUnit);
          // The trail, in scene units, from the engine back.
          const pts = t.pts;
          pts[0].x = tmp.x;
          pts[0].y = tmp.y;
          pts[0].z = tmp.z;
          t.age[0] = 0;
          t.cum[0] = 0;
          const n = Math.min(RIBBON_CAP, t.trail.pts.length + 1);
          for (let k = 1; k < n; k++) {
            const p = t.trail.pts[k - 1];
            pts[k].x = (p.x - o.at.x) / o.s;
            pts[k].y = (p.z - o.at.z) / o.s;
            pts[k].z = (p.y - o.at.y) / o.s;
            t.age[k] = o.nowMs - p.t;
            t.cum[k] = t.cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y, pts[k].z - pts[k - 1].z) * MODEL_SCALE;
          }
          fillRibbons(t.buffers, pts, n, t.cum, t.age, {
            startM: Math.max(12, 0.035 * drawn),
            endM: Math.max(80, 0.2 * drawn),
            metresPerScene: MODEL_SCALE,
            altFactor,
          });
          for (const name of ['position', 'aU', 'aV', 'aAlpha', 'aShade']) (t.geometry.getAttribute(name) as ThreeNS.BufferAttribute).needsUpdate = true;
          t.geometry.setDrawRange(0, indexCount(n));
          (t.material.uniforms.uColor.value as ThreeNS.Color).copy(color);
        });
      }
      // A plane that is no longer there takes its trails with it.
      for (const [key, list] of trailsByKey) {
        if (live.has(key)) continue;
        list.forEach(disposeTrailMesh);
        trailsByKey.delete(key);
      }
    },

    clearTrails() {
      for (const list of trailsByKey.values()) list.forEach(disposeTrailMesh);
      trailsByKey.clear();
    },

    dispose() {
      for (const list of trailsByKey.values()) list.forEach(disposeTrailMesh);
      trailsByKey.clear();
      [...glows].forEach(g => g.dispose());
      scene.remove(group);
      flame.dispose();
      flameGeometry.dispose();
      discGeometry.dispose();
    },
  };
}

