// Clouds in the street view's sky, while the Clouds layer is on. Where there is cloud, how much and
// how high comes from the same NOAA satellite mosaic as the Clouds layer (live-clouds.ts), around
// where the viewer stands. The fine shape is made up in a shader: the satellite sees only about
// 3 km a pixel. The canvas lies behind the map's, so buildings stand in front of the clouds.
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  CLOUDS_LAYER, PAD, PADDED, REF_HEIGHT, REF_WIDTH, TILE,
  applyLut, clearSky, frameTime, matchLut, referenceFootprint, referenceHistogram, referenceUrl,
  renderClouds, tileClearSky, tileDaylight, tileHistogram, tileUrl,
  type Band, type Tile,
} from './live-clouds';
import { streetObserver } from './street-view';

const RAD = Math.PI / 180;
/** Canvas pixels per screen pixel: clouds are soft, and the shader is costly. */
const SCALE = 0.5;
const FRAME_MS = 66;
/** The zoom of the one tile fetched around the viewer: a few hundred km across. */
const ZOOM = 7;
const RETRY_MS = 60_000;

const VERTEX = 'attribute vec2 p; varying vec2 ndc; void main() { ndc = p; gl_Position = vec4(p, 0.0, 1.0); }';

const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 ndc;
uniform sampler2D grain;
// From the satellite: opacity of the cloud in alpha, height of its top in red. North is the first row.
uniform sampler2D weather;
uniform float span;
uniform vec3 right, up, ahead;
uniform vec2 tanHalf;
uniform float time;

const vec3 SUN = vec3(0.48, 0.36, 0.80);
const float BASE = 1.5;
const float TOP = 3.0;

float noise(vec3 x) {
  vec3 p = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = p.xy + vec2(37.0, 17.0) * p.z + f.xy;
  vec2 v = texture2D(grain, (uv + 0.5) / 256.0).yx;
  return mix(v.x, v.y, f.z);
}

// p is in km east, north and up of the viewer.
float density(vec3 p) {
  vec4 seen = texture2D(weather, 0.5 + vec2(p.x, -p.y) / span);
  if (seen.a < 0.03) return 0.0;
  float h = (p.z - BASE) / (TOP - BASE);
  vec3 q = p * 1.15 + vec3(time * 0.012, time * 0.005, 0.0);
  float n = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    n += a * noise(q);
    q *= 2.13;
    a *= 0.5;
  }
  // Flat bottoms and rounded tops, taller where the satellite sees colder cloud.
  float shape = smoothstep(0.0, 0.1, h) * (1.0 - smoothstep(0.2, mix(0.55, 1.0, seen.r), h));
  // The more cloud the satellite sees, the less of the noise is cut away.
  return clamp((n * shape - mix(0.72, 0.14, seen.a)) * 3.5, 0.0, 1.0) * smoothstep(0.03, 0.2, seen.a);
}

void main() {
  vec3 ray = normalize(ahead + right * ndc.x * tanHalf.x + up * ndc.y * tanHalf.y);
  if (ray.z < 0.025) discard;
  float near = BASE / ray.z;
  float far = min(TOP / ray.z, near + 6.0);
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

async function pixels(url: string, width: number, height: number): Promise<Uint8ClampedArray> {
  const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`NOAA HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  if (bitmap.width !== width || bitmap.height !== height) throw new Error('NOAA sent the wrong size');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, width, height).data;
}

async function reference(band: Band, time: string): Promise<Uint8Array> {
  const rgba = await pixels(referenceUrl(band, time), REF_WIDTH, REF_HEIGHT);
  const grey = new Uint8Array(REF_WIDTH * REF_HEIGHT);
  for (let i = 0; i < grey.length; i++) grey[i] = rgba[i * 4];
  return grey;
}

/** The satellite's cloud in a square centred on a point, made the way the Clouds layer's tiles are. */
async function around(lng: number, lat: number, time: string) {
  const n = 2 ** ZOOM;
  // A tile that starts between the usual ones, so the viewer is in the middle of it.
  const tile: Tile = {
    z: ZOOM,
    x: ((lng + 180) / 360) * n - 0.5,
    y: ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * n - 0.5,
    time,
  };
  const at = Date.parse(time);
  const daylit = tileDaylight(tile.z, tile.x, tile.y, at) > 0;
  const [ir, vis, refIr, refVis] = await Promise.all([
    pixels(tileUrl('ir', tile), PADDED, PADDED),
    daylit ? pixels(tileUrl('vis', tile), PADDED, PADDED) : null,
    reference('ir', time),
    daylit ? reference('vis', time) : null,
  ]);
  const match = (rgba: Uint8ClampedArray, ref: Uint8Array) => {
    const lut = matchLut(tileHistogram(rgba), referenceHistogram(ref, referenceFootprint(tile.z, tile.x, tile.y)));
    if (lut) applyLut(rgba, lut);
  };
  match(ir, refIr);
  if (vis && refVis) match(vis, refVis);
  const clear = tileClearSky(tile.z, tile.x, tile.y, clearSky(refIr));
  const cloud = renderClouds({ ir, clear, vis, z: tile.z, x: tile.x, y: tile.y, time: at });

  const texels = new Uint8Array(PADDED * PADDED * 4);
  for (let i = 0; i < PADDED * PADDED; i++) {
    texels[i * 4] = cloud.height[i];
    texels[i * 4 + 3] = cloud.rgba[i * 4 + 3];
  }
  // The share of cloud within about 25 km of the viewer, to tell them.
  const span = ((40_075 * Math.cos(lat * RAD)) / n) * (PADDED / TILE);
  const reach = Math.round((25 / span) * PADDED);
  const mid = PAD + TILE / 2;
  let sum = 0;
  let count = 0;
  for (let y = mid - reach; y <= mid + reach; y++)
    for (let x = mid - reach; x <= mid + reach; x++) {
      sum += texels[(y * PADDED + x) * 4 + 3];
      count++;
    }
  return { texels, span, cover: sum / count / 255 };
}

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

  const texture = (unit: number, wrap: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  };
  // Random dots, green being red shifted by (37, 17): one lookup then gives two layers of 3D noise.
  const dots = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < 256 * 256; i++) dots[i * 4] = Math.random() * 256;
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) dots[(y * 256 + x) * 4 + 1] = dots[(((y - 17) & 255) * 256 + ((x - 37) & 255)) * 4];
  texture(0, gl.REPEAT);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, dots);
  // The satellite's picture goes in unit 1, which stays active.
  texture(1, gl.CLAMP_TO_EDGE);

  const at = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform1i(at('grain'), 0);
  gl.uniform1i(at('weather'), 1);
  return { gl, right: at('right'), up: at('up'), ahead: at('ahead'), tanHalf: at('tanHalf'), time: at('time'), span: at('span') };
}

export function addSkyClouds(map: MapLibreMap): void {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  const note = document.createElement('div');
  note.style.cssText =
    'position:absolute;left:8px;bottom:calc(var(--credit-h, 14px) + 8px);z-index:2;pointer-events:none;' +
    'font:11px/1.35 Arial,sans-serif;color:#fff;text-shadow:0 0 3px #000,0 0 2px #000;';
  let scene: ReturnType<typeof build> | undefined;
  let frame = 0;
  let drawnAt = 0;
  let drawnView = '';
  /** The satellite picture in the shader: of where, of when, and how wide in km. */
  let held: { lng: number; lat: number; time: string; span: number } | null = null;
  let loading = false;
  let failedAt = 0;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wanted = () => Boolean(streetObserver() && map.getLayer(CLOUDS_LAYER));

  /** Fetches the satellite picture when there is none, a newer hour is out, or the viewer has moved. */
  function refresh(): void {
    const viewer = streetObserver();
    if (!viewer || !scene || loading || Date.now() - failedAt < RETRY_MS) return;
    const { lng, lat } = viewer;
    const time = frameTime();
    const near = held && Math.abs(held.lng - lng) < 0.2 && Math.abs(held.lat - lat) < 0.2;
    if (near && held!.time === time) return;
    if (!near) {
      held = null;
      note.textContent = 'Reading the satellite clouds…';
    }
    loading = true;
    around(lng, lat, time)
      .then(({ texels, span, cover }) => {
        const { gl } = scene!;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, PADDED, PADDED, 0, gl.RGBA, gl.UNSIGNED_BYTE, texels);
        held = { lng, lat, time, span };
        drawnView = '';
        note.textContent = `Satellite cloud ${time.slice(11, 16)} UTC · ${Math.round(cover * 100)}% overhead`;
      })
      .catch(error => {
        console.warn('[sky-clouds]', error);
        failedAt = Date.now();
        note.textContent = 'Satellite clouds unavailable';
      })
      .finally(() => {
        loading = false;
      });
  }

  function tick(now: number): void {
    if (!wanted() || !scene) {
      canvas.remove();
      note.remove();
      frame = 0;
      return;
    }
    frame = requestAnimationFrame(tick);
    refresh();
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
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!held) return;
    const fov = (map as unknown as { transform: { fov?: number } }).transform.fov ?? 36.87;
    const tanY = Math.tan((fov * RAD) / 2);
    gl.uniform3f(scene.right, Math.cos(bearing), -Math.sin(bearing), 0);
    gl.uniform3f(scene.up, -Math.sin(tilt) * Math.sin(bearing), -Math.sin(tilt) * Math.cos(bearing), Math.cos(tilt));
    gl.uniform3f(scene.ahead, Math.cos(tilt) * Math.sin(bearing), Math.cos(tilt) * Math.cos(bearing), Math.sin(tilt));
    gl.uniform2f(scene.tanHalf, (tanY * width) / height, tanY);
    gl.uniform1f(scene.span, held.span);
    gl.uniform1f(scene.time, still ? 0 : now / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Entering the street and switching the layer on both redraw the map.
  map.on('render', () => {
    if (frame || !wanted()) return;
    scene ??= build(canvas);
    if (!scene) return;
    // Before the map's canvas, so behind it.
    map.getContainer().insertBefore(canvas, map.getCanvasContainer());
    map.getContainer().append(note);
    drawnView = '';
    frame = requestAnimationFrame(tick);
  });
}
