// Extras for the sky of the 3D view, kept apart from the view itself:
//  - stars at night, behind the ground and the plane;
//  - a soft haze along the horizon, under the plane;
//  - the horizon colour wherever nothing is drawn, so the universe picture never shows through.
import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl';
import { plane3DIsFlat } from './plane-3d';
import { lookForElevation, sunPosition } from './sun';

const STARS = 'plane-sky-stars';
const HAZE = 'plane-sky-haze';
const COUNT = 7000;
const RAD = Math.PI / 180;
/** How often the light of the hour is worked out again, ms. The sun moves very slowly. */
const LIGHT_EVERY_MS = 1000;

const CAMERA = `
  uniform vec3 uRight, uUp, uForward;
  uniform vec2 uTan;
`;

const STAR_VERTEX = `
  attribute vec3 aDir;
  attribute vec4 aLook; // colour, brightness
  uniform float uRatio, uNight;
  varying vec4 vColor;
  ${CAMERA}
  void main() {
    float depth = dot(aDir, uForward);
    vec2 p = vec2(dot(aDir, uRight), dot(aDir, uUp)) / (max(depth, 0.001) * uTan);
    gl_Position = depth > 0.0 ? vec4(p, 0.99999, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = (1.2 + 2.2 * aLook.a) * uRatio;
    // The thick air near the horizon dims the stars.
    float air = smoothstep(0.005, 0.16, aDir.z);
    vColor = vec4(aLook.rgb, (0.25 + 0.75 * aLook.a) * air * uNight);
  }
`;

const STAR_FRAGMENT = `
  precision mediump float;
  varying vec4 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = vColor.a * (1.0 - smoothstep(0.2, 1.0, d));
    gl_FragColor = vec4(vColor.rgb * a, a);
  }
`;

const QUAD_VERTEX = `
  attribute vec2 aPos;
  varying vec2 vPos;
  void main() {
    vPos = aPos;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const QUAD_FRAGMENT = `
  precision highp float;
  varying vec2 vPos;
  uniform vec3 uColor;
  uniform float uFill;
  ${CAMERA}
  void main() {
    vec3 ray = normalize(uForward + uRight * vPos.x * uTan.x + uUp * vPos.y * uTan.y);
    // Angle above or below the horizon, in degrees.
    float el = degrees(asin(ray.z));
    float width = el > 0.0 ? 1.8 : 1.0;
    float haze = 0.55 * exp(-pow(el / width, 2.0));
    float a = uFill > 0.5 ? 1.0 : haze;
    gl_FragColor = vec4(uColor * a, a);
  }
`;

/** Stars spread evenly over the upper sky: many faint ones, few bright ones. The same every time. */
function makeStars(): Float32Array {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tints = [[0.72, 0.8, 1], [1, 1, 1], [1, 1, 1], [1, 0.95, 0.86], [1, 0.82, 0.64]];
  const data = new Float32Array(COUNT * 7);
  for (let i = 0; i < COUNT; i++) {
    const z = random();
    const az = random() * 2 * Math.PI;
    const flat = Math.sqrt(1 - z * z);
    const tint = tints[Math.floor(random() * tints.length)];
    data.set([flat * Math.sin(az), flat * Math.cos(az), z, ...tint, Math.pow(random(), 5)], i * 7);
  }
  return data;
}

function createProgram(gl: WebGLRenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.warn('[plane-sky]', gl.getProgramInfoLog(program));
  return program;
}

export function addPlaneSky(map: MapLibreMap): void {
  const space = document.getElementById('space');
  const ink = document.createElement('canvas').getContext('2d');
  const stars = makeStars();

  /** The light of the hour where the camera looks. Both layers share it. */
  let light: { at: number; night: number; horizon: string; color: number[] } | null = null;
  const lightNow = () => {
    const now = performance.now();
    if (light && now - light.at < LIGHT_EVERY_MS) return light;
    const { lat, lng } = map.getCenter();
    const elevation = sunPosition(new Date(), lat, lng).elevationDeg;
    const horizon = lookForElevation(elevation).horizon;
    let color = [0.65, 0.78, 0.93];
    if (ink) {
      ink.fillStyle = horizon;
      const hex = String(ink.fillStyle);
      if (hex.startsWith('#')) color = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    }
    light = { at: now, night: Math.min(1, Math.max(0, (-elevation - 4) / 8)), horizon, color };
    return light;
  };

  /** The camera's directions (east, north, up) this frame, with the light. */
  const scene = () => {
    const bearing = map.getBearing() * RAD;
    const tilt = (map.getPitch() - 90) * RAD;
    const fov = (map as unknown as { transform: { fov?: number } }).transform.fov ?? 36.87;
    const tanY = Math.tan((fov * RAD) / 2);
    const canvas = map.getCanvas();
    const { night, horizon, color } = lightNow();
    return {
      right: [Math.cos(bearing), -Math.sin(bearing), 0],
      up: [-Math.sin(tilt) * Math.sin(bearing), -Math.sin(tilt) * Math.cos(bearing), Math.cos(tilt)],
      forward: [Math.cos(tilt) * Math.sin(bearing), Math.cos(tilt) * Math.cos(bearing), Math.sin(tilt)],
      tan: [(tanY * canvas.width) / canvas.height, tanY],
      ratio: canvas.width / Math.max(1, canvas.clientWidth),
      night,
      horizon,
      color,
    };
  };

  /** Where each program keeps its inputs: asked for once, as asking the graphics card is slow. */
  const uniforms = new WeakMap<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  const attributes = new WeakMap<WebGLProgram, Map<string, number>>();
  const uniform = (gl: WebGLRenderingContext, program: WebGLProgram, name: string) => {
    let known = uniforms.get(program);
    if (!known) uniforms.set(program, (known = new Map()));
    let at = known.get(name);
    if (at === undefined) known.set(name, (at = gl.getUniformLocation(program, name)));
    return at;
  };

  const layer = (id: string): CustomLayerInterface => {
    let quad: { program: WebGLProgram; buffer: WebGLBuffer } | null = null;
    let points: { program: WebGLProgram; buffer: WebGLBuffer } | null = null;
    const build = (gl: WebGLRenderingContext, vertex: string, fragment: string, data: Float32Array) => {
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return { program: createProgram(gl, vertex, fragment), buffer };
    };
    const attribute = (gl: WebGLRenderingContext, program: WebGLProgram, name: string, size: number, stride: number, offset: number) => {
      let known = attributes.get(program);
      if (!known) attributes.set(program, (known = new Map()));
      let at = known.get(name);
      if (at === undefined) known.set(name, (at = gl.getAttribLocation(program, name)));
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, offset);
    };
    const use = (gl: WebGLRenderingContext, program: WebGLProgram, s: ReturnType<typeof scene>) => {
      gl.useProgram(program);
      const at = (name: string) => uniform(gl, program, name);
      gl.uniform3fv(at('uRight'), s.right);
      gl.uniform3fv(at('uUp'), s.up);
      gl.uniform3fv(at('uForward'), s.forward);
      gl.uniform2fv(at('uTan'), s.tan);
      return at;
    };
    return {
      id,
      type: 'custom',
      renderingMode: '3d',
      onAdd(_map, context) {
        const gl = context as WebGLRenderingContext;
        quad = build(gl, QUAD_VERTEX, QUAD_FRAGMENT, new Float32Array([-1, -1, 3, -1, -1, 3]));
        if (id === STARS) points = build(gl, STAR_VERTEX, STAR_FRAGMENT, stars);
      },
      render(context) {
        if (!quad) return;
        const gl = context as WebGLRenderingContext;
        const s = scene();
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.STENCIL_TEST);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.enable(gl.BLEND);

        // The bottom layer fills only what is still empty; the top one lays the haze over the ground.
        const at = use(gl, quad.program, s);
        gl.uniform3fv(at('uColor'), s.color);
        gl.uniform1f(at('uFill'), id === STARS ? 1 : 0);
        gl.blendFunc(id === STARS ? gl.ONE_MINUS_DST_ALPHA : gl.ONE, id === STARS ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad.buffer);
        attribute(gl, quad.program, 'aPos', 2, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        if (points && s.night > 0) {
          const star = use(gl, points.program, s);
          gl.uniform1f(star('uRatio'), s.ratio);
          gl.uniform1f(star('uNight'), s.night);
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LEQUAL);
          gl.depthRange(0, 1);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.bindBuffer(gl.ARRAY_BUFFER, points.buffer);
          attribute(gl, points.program, 'aDir', 3, 28, 0);
          attribute(gl, points.program, 'aLook', 4, 28, 12);
          gl.drawArrays(gl.POINTS, 0, COUNT);
        }
        // For the moment a new map style has no layers of ours yet.
        if (space && id === STARS) space.style.background = s.horizon;
      },
    };
  };

  const add = () => {
    if (!plane3DIsFlat()) return;
    try {
      const bottom = map.getStyle().layers[0]?.id;
      if (!map.getLayer(STARS)) map.addLayer(layer(STARS), bottom);
      if (!map.getLayer(HAZE)) map.addLayer(layer(HAZE), map.getLayer('plane-3d') ? 'plane-3d' : undefined);
    } catch {
      /* the style is being replaced: 'style.load' tries again */
    }
  };

  const remove = () => {
    for (const id of [STARS, HAZE]) if (map.getLayer(id)) map.removeLayer(id);
    space?.style.removeProperty('background');
  };

  window.addEventListener('plane-3d-look', event => {
    // The next opening may be somewhere else: work the light out afresh.
    light = null;
    if ((event as CustomEvent<{ open: boolean }>).detail.open) add();
    else remove();
  });
  map.on('style.load', add);
}
