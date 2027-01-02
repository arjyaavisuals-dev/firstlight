// The universe behind the Earth: 9,096 catalogued stars over a soft Milky Way, turned to match
// where the map is looking and the time of day. Ported from Bilawal-gods-eye
// (src/render/cesium/starrySky.js, MIT licence, copyright (c) 2026 Bilawal Sidhu) from Cesium to
// plain WebGL. Stars: Yale Bright Star Catalogue. Milky Way: ESO/S. Brunier, CC BY 4.0.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { cameraBasis, STAR_FLOATS, starVertices } from './sky-math';

/** Brightness of the Milky Way glow; the stars carry the sky. */
const MILKY_WAY = 0.4;
/** The view across the longer side of the screen, as in the original. */
const FOV = (60 * Math.PI) / 180;
const FACES = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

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
  if (!glow || !star) return canvas;

  let cube: WebGLTexture | null = null;
  let stars: { vao: WebGLVertexArrayObject; count: number } | null = null;
  const empty = gl.createVertexArray();
  let drawn = '';

  function draw(): void {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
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
      const at = (name: string) => gl!.getUniformLocation(p, name);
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
