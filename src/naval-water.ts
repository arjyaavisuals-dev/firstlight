// Rippling sea around the ship in the 3D vessel view.
//
// The wave simulation is adapted from threejs-water (MIT License).
// Original work Copyright (c) 2011 Evan Wallace
// Modified work Copyright (c) 2026 Yong Su
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
import * as THREE from 'three';

/** Width of the water patch, in metres. */
const SIZE = 700;
const GRID = 256;
const STEP = 1 / 30;
/** Height above the map, so the two surfaces do not flicker. */
const LEVEL = 1.5;

const quadVertex = `
varying vec2 coord;
void main() {
  coord = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

// R: height, G: velocity.
const stepFragment = `
uniform sampler2D tInput;
uniform vec2 dropCenter;
uniform float dropStrength;
varying vec2 coord;
void main() {
  vec2 d = vec2(1.0 / ${GRID}.0, 0.0);
  vec4 info = texture2D(tInput, coord);
  float average = 0.25 * (
    texture2D(tInput, coord + d.xy).r + texture2D(tInput, coord - d.xy).r +
    texture2D(tInput, coord + d.yx).r + texture2D(tInput, coord - d.yx).r);
  info.g += (average - info.r) * 0.6;
  info.g *= 0.99;
  info.r += info.g;
  float drop = max(0.0, 1.0 - length(coord - dropCenter) * ${GRID}.0 / 4.0);
  info.r += (0.5 - 0.5 * cos(drop * 3.14159265)) * dropStrength;
  // Soak up waves at the edges, as open sea has no walls to bounce them back.
  vec2 edge = min(coord, 1.0 - coord);
  info.rg *= mix(0.9, 1.0, smoothstep(0.0, 0.1, min(edge.x, edge.y)));
  gl_FragColor = info;
}`;

const surfaceVertex = `
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const surfaceFragment = `
uniform sampler2D water;
uniform vec3 eye;
uniform float time;
varying vec2 vUv;
varying vec3 vWorld;

// Slope of one long wave.
vec2 swell(vec2 p, vec2 dir, float length, float steepness) {
  float k = 6.2831853 / length;
  return dir * steepness * cos(dot(p, dir) * k - time * sqrt(9.8 * k));
}

void main() {
  vec2 d = vec2(1.0 / ${GRID}.0, 0.0);
  vec2 ripple = vec2(
    texture2D(water, vUv + d.xy).r - texture2D(water, vUv - d.xy).r,
    texture2D(water, vUv - d.yx).r - texture2D(water, vUv + d.yx).r);
  vec2 p = vWorld.xz;
  vec2 slope = ripple * 1.5
    + swell(p, vec2(0.80, 0.60), 61.0, 0.07)
    + swell(p, vec2(-0.45, 0.89), 33.0, 0.06)
    + swell(p, vec2(0.97, -0.24), 17.0, 0.05)
    + swell(p, vec2(0.20, -0.98), 9.0, 0.04);
  vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 view = normalize(eye - vWorld);
  vec3 sun = normalize(vec3(40.0, 100.0, 60.0));
  float fresnel = mix(0.02, 1.0, pow(1.0 - max(dot(normal, view), 0.0), 5.0));
  vec3 reflected = reflect(-view, normal);
  vec3 sky = mix(vec3(0.62, 0.74, 0.84), vec3(0.18, 0.38, 0.62), clamp(reflected.y, 0.0, 1.0));
  vec3 deep = vec3(0.02, 0.13, 0.20) * (0.7 + 0.5 * max(dot(normal, sun), 0.0));
  vec3 color = mix(deep, sky, fresnel);
  color += vec3(1.0, 0.92, 0.75) * pow(max(dot(reflected, sun), 0.0), 200.0);
  float alpha = 0.92 * (1.0 - smoothstep(0.25, 0.5, length(vUv - 0.5)));
  gl_FragColor = vec4(color, alpha);
}`;

export function createNavalWater(heading: number) {
  const options: THREE.RenderTargetOptions = { type: THREE.HalfFloatType, depthBuffer: false };
  let read = new THREE.WebGLRenderTarget(GRID, GRID, options);
  let write = new THREE.WebGLRenderTarget(GRID, GRID, options);

  const stepMaterial = new THREE.ShaderMaterial({
    vertexShader: quadVertex,
    fragmentShader: stepFragment,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: { tInput: { value: null }, dropCenter: { value: new THREE.Vector2() }, dropStrength: { value: 0 } },
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), stepMaterial);
  quad.frustumCulled = false;
  const simScene = new THREE.Scene();
  simScene.add(quad);
  const simCamera = new THREE.Camera();

  const material = new THREE.ShaderMaterial({
    vertexShader: surfaceVertex,
    fragmentShader: surfaceFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { water: { value: read.texture }, eye: { value: new THREE.Vector3() }, time: { value: 0 } },
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2), material);
  mesh.position.y = LEVEL;
  mesh.rotation.y = heading;
  mesh.frustumCulled = false;

  const eye = new THREE.Vector4();
  let last = 0;
  let waiting = 0;

  /** A drop at a point given in metres from the middle of the ship. */
  function drop(x: number, z: number, strength: number): void {
    stepMaterial.uniforms.dropCenter.value.set(x / SIZE + 0.5, 0.5 - z / SIZE);
    stepMaterial.uniforms.dropStrength.value = strength;
  }

  return {
    mesh,
    /** Move the waves on. Call from the map layer's prerender. */
    update(renderer: THREE.WebGLRenderer, now: number): void {
      const passed = last ? Math.min((now - last) / 1000, 0.1) : STEP;
      last = now;
      waiting += passed;
      material.uniforms.time.value += passed;
      while (waiting >= STEP) {
        waiting -= STEP;
        const strength = Math.random() < 0.5 ? 0.25 : -0.25;
        if (Math.random() < 0.6) {
          // Along the hull, as the ship rocks. The ship is about 155 m long.
          const angle = Math.random() * Math.PI * 2;
          drop(Math.cos(angle) * 14, Math.sin(angle) * 78, strength);
        } else {
          drop((Math.random() - 0.5) * SIZE * 0.7, (Math.random() - 0.5) * SIZE * 0.7, strength);
        }
        stepMaterial.uniforms.tInput.value = read.texture;
        renderer.setRenderTarget(write);
        renderer.render(simScene, simCamera);
        [read, write] = [write, read];
      }
      renderer.setRenderTarget(null);
      material.uniforms.water.value = read.texture;
    },
    /** Find the viewer's position from the matrix that draws the scene. */
    look(inverseProjection: THREE.Matrix4): void {
      eye.set(0, 0, 1, 0).applyMatrix4(inverseProjection);
      material.uniforms.eye.value.set(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w);
    },
    dispose(): void {
      read.dispose();
      write.dispose();
      quad.geometry.dispose();
      stepMaterial.dispose();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
