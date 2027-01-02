// The universe behind the Earth: 9,096 catalogued stars over a soft Milky Way, turned to match
// where the map is looking and the time of day. Ported from Bilawal-gods-eye
// (src/render/cesium/starrySky.js, MIT licence, copyright (c) 2026 Bilawal Sidhu) from Cesium to
// plain WebGL. Stars: Yale Bright Star Catalogue. Milky Way: ESO/S. Brunier, CC BY 4.0.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { constrained } from './device';
import { cameraBasis, siderealAngle, STAR_FLOATS, starVertices } from './sky-math';
import { sunAmongStars } from './sun';

/** Brightness of the Milky Way glow; the stars carry the sky. */
const MILKY_WAY = 0.4;
/** The view across the longer side of the screen, as in the original. */
const FOV = (60 * Math.PI) / 180;
const FACES = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

/** The sun's true angular radius, radians. */
const SUN_RADIUS = (0.266 * Math.PI) / 180;
/** How far its glare reaches, as a share of the screen's longer side. */
const SUN_GLARE = 0.2;

// The sun as a camera in orbit records it: a small, burnt-out disc at its true size, glare falling
// away round it, and the thin star an aperture makes. Drawn on one square no bigger than the glare.
const SUN_VS = `#version 300 es
uniform vec2 u_size, u_at;
uniform float u_reach;
out vec2 v_offset;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  v_offset = corner * u_reach;
  gl_Position = vec4((u_at + v_offset) / u_size * 2.0 - 1.0, 0.0, 1.0);
}`;

const SUN_FS = `#version 300 es
precision highp float;
in vec2 v_offset;
uniform float u_disc, u_reach, u_ratio;
out vec4 color;
void main() {
  float d = length(v_offset);
  float disc = 1.0 - smoothstep(u_disc - 1.0, u_disc + 1.0, d);
  float bloom = exp(-max(d - u_disc, 0.0) / (1.5 * u_disc));
  float veil = 1.0 / (1.0 + pow(d / (4.0 * u_disc), 2.0));
  // Six thin rays, fainter the further out.
  float rays = 0.0;
  for (int i = 0; i < 3; i++) {
    float a = 0.31 + float(i) * 1.0471976;
    float across = dot(v_offset, vec2(-sin(a), cos(a)));
    rays += exp(-across * across / (0.8 * u_ratio * u_ratio));
  }
  rays *= 0.17 * exp(-d / (8.0 * u_disc));
  vec3 light = vec3(disc) + vec3(1.0, 0.96, 0.9) * (0.85 * bloom + rays) + vec3(1.0, 0.86, 0.66) * 0.3 * veil;
  light *= 1.0 - smoothstep(0.35 * u_reach, u_reach, d);
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color = vec4(clamp(light + (noise - 0.5) / 255.0, 0.0, 1.0), 1.0);
}`;

/**
 * Where to face the globe so the sun stands just above it: over the night side, north of the point
 * opposite the sun, and a little west of it so the turning carries the sun across.
 */
export function viewWithSun(ms: number, width: number, height: number, zoom: number, pitch: number): [number, number] {
  const { ra, dec } = sunAmongStars(ms);
  const focal = Math.max(width, height) / 2 / Math.tan(FOV / 2);
  // The globe on screen, by MapLibre's camera (36.87 degrees high): its radius, and how far the tilt drops it.
  const camera = 1.5 * height;
  const tilt = (pitch * Math.PI) / 180;
  let lat = 0;
  // The globe's size depends on the latitude faced, which depends on its size: a few rounds settle it.
  for (let i = 0; i < 4; i++) {
    const radius = (512 * 2 ** zoom) / (2 * Math.PI) / Math.cos((lat * Math.PI) / 180);
    const seen = (camera * radius) / Math.sqrt(camera * camera + 2 * camera * radius);
    const drop = (camera * radius * Math.sin(tilt)) / (camera + radius * Math.cos(tilt));
    const up = Math.min(seen - drop + 0.08 * height, 0.42 * height);
    lat = Math.max(-75, Math.min(75, (-dec * 180) / Math.PI + pitch + (Math.atan(up / focal) * 180) / Math.PI));
  }
  const lng = ((ra - siderealAngle(ms)) * 180) / Math.PI + 180 - 14 * Math.min(1, width / height);
  return [((((lng + 180) % 360) + 360) % 360) - 180, lat];
}

const GLOW_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const GLOW_FS = `#version 300 es
precision highp float;
uniform samplerCube u_cube;
uniform vec3 u_forward, u_right, u_up;
uniform vec2 u_size;
uniform float u_focal;
out vec4 color;
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_size) / u_focal;
  vec3 glow = texture(u_cube, u_forward + u_right * p.x + u_up * p.y).rgb * ${MILKY_WAY};
  // Dither: the dim glow spans only a few 8-bit steps.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color = vec4(max(glow + (noise - 0.5) / 255.0, 0.0), 1.0);
}`;

const STAR_VS = `#version 300 es
in vec3 a_direction;
in float a_sigma;
in vec4 a_color;
uniform vec3 u_forward, u_right, u_up;
uniform vec2 u_size;
uniform float u_focal, u_ratio;
out vec4 v_color;
out float v_sigma, v_radius;
void main() {
  vec3 eye = vec3(dot(a_direction, u_right), dot(a_direction, u_up), dot(a_direction, u_forward));
  gl_Position = vec4(eye.xy * 2.0 * u_focal / u_size, 0.0, eye.z);
  v_sigma = a_sigma * u_ratio;
  v_radius = ceil(3.0 * v_sigma) + 1.0;
  gl_PointSize = 2.0 * v_radius;
  v_color = a_color;
}`;

const STAR_FS = `#version 300 es
precision highp float;
in vec4 v_color;
in float v_sigma, v_radius;
out vec4 color;
void main() {
  vec2 offset = (gl_PointCoord - 0.5) * (2.0 * v_radius);
  float alpha = v_color.a * exp(-0.5 * dot(offset, offset) / (v_sigma * v_sigma));
  if (alpha < 1.0 / 512.0) discard;
  color = vec4(v_color.rgb * alpha, alpha);
}`;

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram | null {
  const out = gl.createProgram()!;
  for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(out, shader);
  }
  // Fixed places for the star attributes.
  ['a_direction', 'a_sigma', 'a_color'].forEach((name, i) => gl.bindAttribLocation(out, i, name));
  gl.linkProgram(out);
  if (gl.getProgramParameter(out, gl.LINK_STATUS)) return out;
  console.warn('[sky]', gl.getProgramInfoLog(out));
  return null;
}

const image = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`no ${url}`));
    img.src = url;
  });

/** Whether the Earth hides the whole sky: its edge is outside the screen's corners. */
function covered(map: MapLibreMap, width: number, height: number): boolean {
  // Steeply tilted, the horizon is in the picture.
  const pitch = (map.getPitch() * Math.PI) / 180;
  if (map.getPitch() > 45) return false;
  // The flat map has bare edges until it is well zoomed in.
  if (map.getProjection?.()?.type === 'mercator' && map.getZoom() < 6) return false;
  const radius = (512 * 2 ** map.getZoom()) / (2 * Math.PI) / Math.cos((map.getCenter().lat * Math.PI) / 180);
  // MapLibre's camera is 1.5 screen heights from the point it looks at.
  const camera = 1.5 * height;
  const toCentre = Math.hypot(radius * Math.sin(pitch), camera + radius * Math.cos(pitch));
  const offAxis = Math.atan2(radius * Math.sin(pitch), camera + radius * Math.cos(pitch));
  const corner = Math.atan(Math.hypot(width, height) / 2 / camera);
  return offAxis + corner < Math.asin(radius / toCentre) - 0.02;
}

/** Fills `holder` with the sky and returns its canvas, for the filters to draw from. */
export function addSky(map: MapLibreMap, holder: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'display:block;width:100%;height:100%;';
  holder.append(canvas);
  // Kept between frames, so the filters can read it whenever they draw.
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  if (!gl) return canvas;
  const glow = program(gl, GLOW_VS, GLOW_FS);
  const star = program(gl, STAR_VS, STAR_FS);
  const sun = program(gl, SUN_VS, SUN_FS);
  if (!glow || !star) return canvas;

  let cube: WebGLTexture | null = null;
  let stars: { vao: WebGLVertexArrayObject; count: number } | null = null;
  const empty = gl.createVertexArray();
  let drawn = '';

  // Looked up once: asking the driver every frame is not free.
  const places = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  const uniform = (p: WebGLProgram, name: string) => {
    let of = places.get(p);
    if (!of) places.set(p, (of = new Map()));
    let at = of.get(name);
    if (at === undefined) of.set(name, (at = gl!.getUniformLocation(p, name)));
    return at;
  };
  // The sky is soft: where every pixel costs, fewer are drawn.
  const maxRatio = constrained() ? 1.25 : 2;

  function draw(): void {
    // Out of sight behind the Earth, it is left as it is.
    if (covered(map, holder.clientWidth, holder.clientHeight)) return;
    const ratio = Math.min(window.devicePixelRatio || 1, maxRatio);
    const width = Math.round(holder.clientWidth * ratio);
    const height = Math.round(holder.clientHeight * ratio);
    if (!width || !height) return;
    const { lng, lat } = map.getCenter();
    const minute = Math.floor(Date.now() / 60_000);
    const key = [lng, lat, map.getBearing(), map.getPitch(), width, height, minute, !!cube, !!stars].join();
    if (key === drawn) return;
    drawn = key;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const basis = cameraBasis(lng, lat, map.getBearing(), map.getPitch(), minute * 60_000);
    const focal = Math.max(width, height) / 2 / Math.tan(FOV / 2);
    gl!.viewport(0, 0, width, height);
    gl!.clearColor(2 / 255, 2 / 255, 10 / 255, 1);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    const use = (p: WebGLProgram) => {
      gl!.useProgram(p);
      const at = (name: string) => uniform(p, name);
      gl!.uniform3fv(at('u_forward'), basis.forward);
      gl!.uniform3fv(at('u_right'), basis.right);
      gl!.uniform3fv(at('u_up'), basis.up);
      gl!.uniform2f(at('u_size'), width, height);
      gl!.uniform1f(at('u_focal'), focal);
      gl!.uniform1f(at('u_ratio'), ratio);
    };
    gl!.disable(gl!.BLEND);
    if (cube) {
      use(glow!);
      gl!.bindTexture(gl!.TEXTURE_CUBE_MAP, cube);
      gl!.bindVertexArray(empty);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    }
    if (stars) {
      use(star!);
      // Starlight adds to the glow.
      gl!.enable(gl!.BLEND);
      gl!.blendFunc(gl!.ONE, gl!.ONE);
      gl!.bindVertexArray(stars.vao);
      gl!.drawArrays(gl!.POINTS, 0, stars.count);
    }
    if (sun) drawSun(basis, focal, width, height, ratio, minute * 60_000, use);
  }

  /** Nothing is drawn while the sun is out of the picture; the Earth, on the canvas above, hides it. */
  function drawSun(basis: ReturnType<typeof cameraBasis>, focal: number, width: number, height: number, ratio: number, ms: number, use: (p: WebGLProgram) => void): void {
    const { ra, dec } = sunAmongStars(ms);
    const to = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
    const along = (axis: ArrayLike<number>) => axis[0]! * to[0]! + axis[1]! * to[1]! + axis[2]! * to[2]!;
    const depth = along(basis.forward);
    if (depth <= 0.1) return;
    const x = width / 2 + (focal * along(basis.right)) / depth;
    const y = height / 2 + (focal * along(basis.up)) / depth;
    const reach = SUN_GLARE * Math.max(width, height);
    if (x < -reach || y < -reach || x > width + reach || y > height + reach) return;
    use(sun!);
    const at = (name: string) => uniform(sun!, name);
    gl!.uniform2f(at('u_at'), x, y);
    gl!.uniform1f(at('u_reach'), reach);
    gl!.uniform1f(at('u_disc'), Math.max(focal * Math.tan(SUN_RADIUS), 3.5 * ratio));
    gl!.enable(gl!.BLEND);
    // Screened over the stars, so nothing burns past white.
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_COLOR);
    gl!.bindVertexArray(empty);
    gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
  }

  /** Something arrived: draw it, and have the filters take the new picture. */
  const arrived = () => {
    draw();
    map.triggerRepaint();
  };

  fetch('/sky/bright_stars.json')
    .then(res => res.json() as Promise<{ stars: number[] }>)
    .then(pack => {
      const data = starVertices(pack.stars);
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const stride = STAR_FLOATS * 4;
      for (const [index, size, offset] of [[0, 3, 0], [1, 1, 3], [2, 4, 4]] as const) {
        gl.enableVertexAttribArray(index);
        gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset * 4);
      }
      stars = { vao, count: data.length / STAR_FLOATS };
      arrived();
    })
    .catch(e => console.warn('[sky] stars unavailable', e));

  Promise.all(FACES.map(face => image(`/sky/milkyway_${face}.webp`)))
    .then(images => {
      cube = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube);
      // The faces come in WebGL's own order: +X, −X, +Y, −Y, +Z, −Z.
      images.forEach((img, i) => gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img));
      gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      arrived();
    })
    .catch(e => console.warn('[sky] Milky Way unavailable', e));

  // With the map's own frames, so the sky turns as the globe does.
  map.on('render', draw);
  window.addEventListener('resize', arrived);
  // The Earth turns among the stars even while the map is still.
  window.setInterval(() => map.triggerRepaint(), 60_000);
  draw();
  return canvas;
}
