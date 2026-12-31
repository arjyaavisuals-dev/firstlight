// Clouds in the street view's sky, while the Clouds layer is on. They are made up in a shader, not
// taken from the satellite picture: a slab of cloud 1.5 to 2.3 km up, lit by a fixed sun. The canvas
// lies behind the map's, so buildings stand in front of the clouds.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { CLOUDS_LAYER } from './live-clouds';
import { streetObserver } from './street-view';

const RAD = Math.PI / 180;
/** Canvas pixels per screen pixel: clouds are soft, and the shader is costly. */
const SCALE = 0.5;
const FRAME_MS = 66;

const VERTEX = 'attribute vec2 p; varying vec2 ndc; void main() { ndc = p; gl_Position = vec4(p, 0.0, 1.0); }';

const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 ndc;
uniform sampler2D grain;
uniform vec3 right, up, ahead;
uniform vec2 tanHalf;
uniform float time;

const vec3 SUN = vec3(0.48, 0.36, 0.80);
const float BASE = 1.5;
const float TOP = 2.3;
const float COVER = 0.48;

float noise(vec3 x) {
  vec3 p = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = p.xy + vec2(37.0, 17.0) * p.z + f.xy;
  vec2 v = texture2D(grain, (uv + 0.5) / 256.0).yx;
  return mix(v.x, v.y, f.z);
}

float density(vec3 p) {
  float h = (p.z - BASE) / (TOP - BASE);
  vec3 q = p * 1.15 + vec3(time * 0.012, time * 0.005, 0.0);
  float n = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    n += a * noise(q);
    q *= 2.13;
    a *= 0.5;
  }
  // Flat bottoms and rounded tops.
  float shape = smoothstep(0.0, 0.15, h) * smoothstep(1.0, 0.35, h);
  return clamp((n * shape - (1.0 - COVER)) * 3.5, 0.0, 1.0);
}

void main() {
  vec3 ray = normalize(ahead + right * ndc.x * tanHalf.x + up * ndc.y * tanHalf.y);
  if (ray.z < 0.025) discard;
  float near = BASE / ray.z;
  float far = min(TOP / ray.z, near + 4.0);
  float stride = (far - near) / 32.0;
  float t = near + stride * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 colour = vec3(0.0);
  float alpha = 0.0;
  for (int i = 0; i < 32; i++) {
    vec3 p = ray * t;
    float d = density(p);
    if (d > 0.01) {
      // The more cloud between here and the sun, the darker.
      float shade = density(p + SUN * 0.12) + density(p + SUN * 0.32);
      float light = exp(-1.4 * shade);
      vec3 tone = mix(vec3(0.55, 0.62, 0.74), vec3(1.0, 0.98, 0.95), light);
      float a = 1.0 - exp(-d * stride * 9.0);
      colour += (1.0 - alpha) * a * tone;
      alpha += (1.0 - alpha) * a;
      if (alpha > 0.98) break;
    }
    t += stride;
  }
  // Lost in the haze towards the horizon.
  float fade = smoothstep(0.025, 0.22, ray.z);
  gl_FragColor = vec4(colour, alpha) * fade;
}
`;

function build(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('[sky-clouds]', gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);

  // Random dots, green being red shifted by (37, 17): one lookup then gives two layers of 3D noise.
  const pixels = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < 256 * 256; i++) pixels[i * 4] = Math.random() * 256;
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) pixels[(y * 256 + x) * 4 + 1] = pixels[(((y - 17) & 255) * 256 + ((x - 37) & 255)) * 4];
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const at = (name: string) => gl.getUniformLocation(program, name);
  return { gl, right: at('right'), up: at('up'), ahead: at('ahead'), tanHalf: at('tanHalf'), time: at('time') };
}

export function addSkyClouds(map: MapLibreMap): void {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  let scene: ReturnType<typeof build> | undefined;
  let frame = 0;
  let drawnAt = 0;
  let drawnView = '';
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wanted = () => Boolean(streetObserver() && map.getLayer(CLOUDS_LAYER));

  function tick(now: number): void {
    if (!wanted() || !scene) {
      canvas.remove();
      frame = 0;
      return;
    }
    frame = requestAnimationFrame(tick);
    const { clientWidth, clientHeight } = map.getCanvas();
    const width = Math.round(clientWidth * SCALE);
    const height = Math.round(clientHeight * SCALE);
    const bearing = map.getBearing() * RAD;
    const tilt = (map.getPitch() - 90) * RAD;
    const view = `${width} ${height} ${bearing} ${tilt}`;
    // At once when the viewer turns; otherwise slowly, for the drift.
    if (view === drawnView && (still || now - drawnAt < FRAME_MS)) return;
    drawnView = view;
    drawnAt = now;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const { gl } = scene;
    const fov = (map as unknown as { transform: { fov?: number } }).transform.fov ?? 36.87;
    const tanY = Math.tan((fov * RAD) / 2);
    gl.viewport(0, 0, width, height);
    gl.uniform3f(scene.right, Math.cos(bearing), -Math.sin(bearing), 0);
    gl.uniform3f(scene.up, -Math.sin(tilt) * Math.sin(bearing), -Math.sin(tilt) * Math.cos(bearing), Math.cos(tilt));
    gl.uniform3f(scene.ahead, Math.cos(tilt) * Math.sin(bearing), Math.cos(tilt) * Math.cos(bearing), Math.sin(tilt));
    gl.uniform2f(scene.tanHalf, (tanY * width) / height, tanY);
    gl.uniform1f(scene.time, still ? 0 : now / 1000);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Entering the street and switching the layer on both redraw the map.
  map.on('render', () => {
    if (frame || !wanted()) return;
    scene ??= build(canvas);
    if (!scene) return;
    // Before the map's canvas, so behind it.
    map.getContainer().insertBefore(canvas, map.getCanvasContainer());
    drawnView = '';
    frame = requestAnimationFrame(tick);
  });
}
