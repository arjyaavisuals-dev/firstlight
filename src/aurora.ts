// The Aurora layer (northern and southern lights): NOAA's OVATION forecast, from
// api/_aurora.ts, as four glowing shells from 100 to 300 km over the globe, with contour lines
// on the ground. The shells are for the globe; the flat map keeps only the lines.
import type { CustomLayerInterface, CustomRenderMethodInput, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import './aurora.css';
import { contourFeatures, decodeGrid } from './aurora-contours';
import { siderealAngle } from './sky-math';
import { sunAmongStars } from './sun';

const SHELLS_ID = 'aurora-shells';
const SOURCE = 'aurora-contours';
const LINES = 'aurora-lines';
const EDGE = 'aurora-edge';
const REFRESH_MS = 5 * 60_000;
/** The curtains drift slowly: this many frames a second is plenty. */
const FRAME_MS = 50;
/** The shells fade out between these zooms, before the camera gets down among them. */
const FADE_ZOOM = [5, 7] as const;
const EARTH_M = 6_371_008.8;
/** Shell height (km) and how much light it gives. */
const SHELLS: [km: number, weight: number][] = [[100, 0.9], [150, 1], [220, 0.65], [300, 0.35]];
const COLUMNS = 180;
const ROWS = 90;

const VERT = `
layout(location = 0) in vec2 a_mercator; // 0..1 across the world
layout(location = 1) in vec2 a_lonlat;   // radians
uniform float u_altitude;
out vec2 v_lonlat;
out vec3 v_world; // on the unit sphere's frame, as MapLibre's globe
void main() {
  v_lonlat = a_lonlat;
  float c = cos(a_lonlat.y);
  v_world = vec3(c * sin(a_lonlat.x), sin(a_lonlat.y), c * cos(a_lonlat.x)) * (1.0 + u_altitude / ${EARTH_M});
  gl_Position = projectTileFor3D(a_mercator, u_altitude);
  // No depth test is used; what the Earth hides is worked out for each pixel below.
  gl_Position.z = 0.0;
}`;

const FRAG = `
precision highp float;
uniform sampler2D u_grid;
uniform vec3 u_camera, u_sun;
uniform float uLayerHeight; // 0 at 100 km, 1 at 300 km
uniform float u_weight, u_time, u_fade, u_daylook;
in vec2 v_lonlat;
in vec3 v_world;
out vec4 color;

const float PI = 3.14159265359;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// Value noise that repeats every 'period' along x, so it has no seam at the dateline.
float noise(vec2 p, float period) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float x0 = mod(i.x, period), x1 = mod(i.x + 1.0, period);
  return mix(mix(hash(vec2(x0, i.y)), hash(vec2(x1, i.y)), f.x),
             mix(hash(vec2(x0, i.y + 1.0)), hash(vec2(x1, i.y + 1.0)), f.x), f.y);
}

void main() {
  // Hidden if the line from the camera meets the Earth before it gets here.
  vec3 ray = v_world - u_camera;
  float a = dot(ray, ray), b = dot(u_camera, ray), c = dot(u_camera, u_camera) - 1.0;
  float disc = b * b - a * c;
  if (disc > 0.0) {
    float t = (-b - sqrt(disc)) / a;
    if (t > 0.0 && t < 0.999) discard;
  }

  vec2 degreesAt = degrees(v_lonlat);
  vec2 uv = vec2((degreesAt.x + 180.5) / 360.0, (degreesAt.y + 90.5) / 181.0);
  float raw = clamp(texture(u_grid, uv).r * 2.55, 0.0, 1.0); // bytes 0..100 to 0..1
  if (raw < 0.025) discard;

  float x = v_lonlat.x / (2.0 * PI) + 0.5;
  float drape = noise(vec2(x * 36.0 + u_time * 0.06, degreesAt.y * 0.25 + u_time * 0.03), 36.0);
  float rays = noise(vec2(x * 180.0 + drape * 3.0 - u_time * 0.25, degreesAt.y * 0.12), 180.0);
  float fine = noise(vec2(x * 540.0 + u_time * 0.7, degreesAt.y * 0.2), 540.0);
  float curtain = (0.2 + 1.2 * smoothstep(0.3, 0.75, mix(rays, fine, 0.35))) * (0.6 + 0.8 * drape);

  vec3 green = vec3(0.12, 0.96, 0.48);   // O 557.7 nm
  vec3 crimson = vec3(0.78, 0.14, 0.24); // O 630.0 nm
  vec3 pink = vec3(0.95, 0.22, 0.58);    // N2
  float fringe = 1.0 - smoothstep(0.0, 0.12, uLayerHeight);
  float strong = smoothstep(0.55, 0.65, raw);
  float crown = smoothstep(0.4, 0.9, uLayerHeight);
  vec3 tint = mix(mix(green, crimson, crown), pink, fringe * strong);

  float alpha = smoothstep(0.025, 0.12, raw) * pow(min(raw / 0.6, 1.0), 0.75) * curtain * u_weight * 0.28;
  // The lower fringe only lights up where the aurora is strong; the crown is wispy.
  alpha *= mix(1.0, mix(0.3, 1.0, strong), fringe);
  alpha *= mix(1.0, smoothstep(0.05, 0.4, raw), crown);
  // Brighter where the line of sight runs along the shell, at the limb.
  vec3 up = normalize(v_world);
  alpha *= min(1.0 / max(abs(dot(up, normalize(u_camera - v_world))), 0.4), 2.2);
  // Faded out in daylight.
  alpha *= mix(0.06, 1.0, 1.0 - smoothstep(-0.18, 0.08, dot(up, u_sun)));

  // Over the white map the colour is darker, to stand out.
  color = vec4(tint * mix(1.0, 0.7, u_daylook), clamp(alpha * u_fade, 0.0, 0.85));
}`;

/** A lat/lon mesh of the whole globe: mercator x, y (0..1), longitude, latitude (radians). */
export function shellMesh(): { vertices: Float32Array; indices: Uint16Array } {
  const vertices = new Float32Array((COLUMNS + 1) * (ROWS + 1) * 4);
  const indices = new Uint16Array(COLUMNS * ROWS * 6);
  let v = 0;
  for (let r = 0; r <= ROWS; r++) {
    // Mercator has no value at the poles themselves.
    const lat = ((-89.9 + (179.8 * r) / ROWS) * Math.PI) / 180;
    const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / (2 * Math.PI);
    for (let c = 0; c <= COLUMNS; c++) {
      vertices.set([c / COLUMNS, y, (c / COLUMNS) * 2 * Math.PI - Math.PI, lat], v);
      v += 4;
    }
  }
  let n = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLUMNS; c++) {
      const a = r * (COLUMNS + 1) + c;
      const b = a + COLUMNS + 1;
      indices.set([a, a + 1, b, b, a + 1, b + 1], n);
      n += 6;
    }
  }
  return { vertices, indices };
}

/** Where the camera is in the globe's frame: the one point the matrix sends to x = y = w = 0. */
export function cameraFromMatrix(m: ArrayLike<number>): [number, number, number] {
  // Solve M p = (0, 0, 1, 0) by elimination. M is column-major.
  const rows = [0, 1, 2, 3].map(r => [m[r]!, m[4 + r]!, m[8 + r]!, m[12 + r]!, r === 2 ? 1 : 0]);
  for (let col = 0; col < 4; col++) {
    let best = col;
    for (let r = col + 1; r < 4; r++) if (Math.abs(rows[r]![col]!) > Math.abs(rows[best]![col]!)) best = r;
    [rows[col], rows[best]] = [rows[best]!, rows[col]!];
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = rows[r]![col]! / rows[col]![col]!;
      for (let k = col; k < 5; k++) rows[r]![k] = rows[r]![k]! - f * rows[col]![k]!;
    }
  }
  const p = rows.map((row, i) => row[4]! / row[i]!);
  return [p[0]! / p[3]!, p[1]! / p[3]!, p[2]! / p[3]!];
}

/** The direction of the sun in the globe's frame, from the same ephemeris as the sky (sky.ts). */
export function sunDirection(ms: number): [number, number, number] {
  const { ra, dec } = sunAmongStars(ms);
  const lon = ra - siderealAngle(ms);
  return [Math.cos(dec) * Math.sin(lon), Math.sin(dec), Math.cos(dec) * Math.cos(lon)];
}

type ShellLayer = CustomLayerInterface & { setGrid(grid: Uint8Array): void; dispose(): void };

export function createShellLayer(map: MapLibreMap, animate: boolean): ShellLayer {
  let gl: WebGL2RenderingContext | null = null;
  let grid: Uint8Array | null = null;
  let dirty = false;
  let texture: WebGLTexture | null = null;
  let mesh: { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number } | null = null;
  const programs = new Map<string, { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null } | null>();
  const born = performance.now();

  /** One program for each projection variant: MapLibre's prelude changes with the projection. */
  function programFor(shader: CustomRenderMethodInput['shaderData']) {
    const known = programs.get(shader.variantName);
    if (known !== undefined) return known;
    const program = gl!.createProgram()!;
    const sources: [number, string][] = [
      [gl!.VERTEX_SHADER, `#version 300 es\n${shader.vertexShaderPrelude}\n${shader.define}\n${VERT}`],
      [gl!.FRAGMENT_SHADER, `#version 300 es\n${FRAG}`],
    ];
    for (const [type, text] of sources) {
      const s = gl!.createShader(type)!;
      gl!.shaderSource(s, text);
      gl!.compileShader(s);
      gl!.attachShader(program, s);
      gl!.deleteShader(s);
    }
    gl!.linkProgram(program);
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) {
      console.warn('[aurora] shader', gl!.getProgramInfoLog(program));
      gl!.deleteProgram(program);
      programs.set(shader.variantName, null);
      return null;
    }
    const places = new Map<string, WebGLUniformLocation | null>();
    const at = (name: string) => {
      if (!places.has(name)) places.set(name, gl!.getUniformLocation(program, name));
      return places.get(name)!;
    };
    const made = { program, at };
    programs.set(shader.variantName, made);
    return made;
  }

  function buildMesh(): void {
    const { vertices, indices } = shellMesh();
    const vao = gl!.createVertexArray()!;
    gl!.bindVertexArray(vao);
    const vbo = gl!.createBuffer()!;
    gl!.bindBuffer(gl!.ARRAY_BUFFER, vbo);
    gl!.bufferData(gl!.ARRAY_BUFFER, vertices, gl!.STATIC_DRAW);
    for (const [index, offset] of [[0, 0], [1, 8]] as const) {
      gl!.enableVertexAttribArray(index);
      gl!.vertexAttribPointer(index, 2, gl!.FLOAT, false, 16, offset);
    }
    const ibo = gl!.createBuffer()!;
    gl!.bindBuffer(gl!.ELEMENT_ARRAY_BUFFER, ibo);
    gl!.bufferData(gl!.ELEMENT_ARRAY_BUFFER, indices, gl!.STATIC_DRAW);
    gl!.bindVertexArray(null);
    mesh = { vao, buffers: [vbo, ibo], count: indices.length };
  }

  function upload(): void {
    texture ??= gl!.createTexture();
    gl!.bindTexture(gl!.TEXTURE_2D, texture);
    // MapLibre may have left these set for its own images.
    gl!.pixelStorei(gl!.UNPACK_FLIP_Y_WEBGL, false);
    gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 1);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R8, 360, 181, 0, gl!.RED, gl!.UNSIGNED_BYTE, grid);
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 4);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.REPEAT);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    dirty = false;
  }

  /** Frees everything on the GPU. Safe to call twice. */
  function dispose(): void {
    if (!gl) return;
    for (const made of programs.values()) if (made) gl.deleteProgram(made.program);
    programs.clear();
    if (mesh) {
      gl.deleteVertexArray(mesh.vao);
      for (const buffer of mesh.buffers) gl.deleteBuffer(buffer);
      mesh = null;
    }
    gl.deleteTexture(texture);
    texture = null;
    dirty = !!grid;
    gl = null;
  }

  return {
    id: SHELLS_ID,
    type: 'custom',
    renderingMode: '3d',
    setGrid(next) {
      grid = next;
      dirty = true;
      map.triggerRepaint();
    },
    dispose,
    onAdd(_map, context) {
      gl = context as WebGL2RenderingContext;
    },
    onRemove: dispose,
    render(_context, args) {
      if (!gl || !grid) return;
      const proj = args.defaultProjectionData;
      // The flat 2D map, and the change to it: no shells.
      if (proj.projectionTransition < 0.999) return;
      const zoom = map.getZoom();
      const fade = Math.min(1, Math.max(0, (FADE_ZOOM[1] - zoom) / (FADE_ZOOM[1] - FADE_ZOOM[0])));
      if (!fade) return;
      const made = programFor(args.shaderData);
      if (!made) return;
      const { program, at } = made;
      if (!mesh) buildMesh();
      gl.activeTexture(gl.TEXTURE0);
      if (dirty) upload();
      else gl.bindTexture(gl.TEXTURE_2D, texture);

      const day = map.getContainer().dataset.look === 'white';
      gl.useProgram(program);
      gl.uniformMatrix4fv(at('u_projection_matrix'), false, proj.mainMatrix as Float32List);
      gl.uniformMatrix4fv(at('u_projection_fallback_matrix'), false, proj.fallbackMatrix as Float32List);
      gl.uniform4f(at('u_projection_tile_mercator_coords'), ...(proj.tileMercatorCoords as [number, number, number, number]));
      gl.uniform4f(at('u_projection_clipping_plane'), ...(proj.clippingPlane as [number, number, number, number]));
      gl.uniform1f(at('u_projection_transition'), proj.projectionTransition);
      gl.uniform3f(at('u_camera'), ...cameraFromMatrix(proj.mainMatrix as ArrayLike<number>));
      gl.uniform3f(at('u_sun'), ...sunDirection(Date.now()));
      gl.uniform1i(at('u_grid'), 0);
      gl.uniform1f(at('u_time'), animate ? (performance.now() - born) / 1000 : 0);
      gl.uniform1f(at('u_fade'), fade);
      gl.uniform1f(at('u_daylook'), day ? 1 : 0);

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      // Light adds to the dark and satellite maps. Adding to white shows nothing, so that look
      // is painted over instead. Alpha is kept right for the sky behind the canvas.
      gl.blendFuncSeparate(gl.SRC_ALPHA, day ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(mesh!.vao);
      for (const [km, weight] of SHELLS) {
        gl.uniform1f(at('u_altitude'), km * 1000);
        gl.uniform1f(at('uLayerHeight'), (km - 100) / 200);
        gl.uniform1f(at('u_weight'), weight);
        gl.drawElements(gl.TRIANGLES, mesh!.count, gl.UNSIGNED_SHORT, 0);
      }
      gl.bindVertexArray(null);
    },
  };
}

type Aurora = {
  observationTime: string | null;
  forecastTime: string | null;
  kp: number | null;
  stormScale: string | null;
  gridBase64: string;
};

const utc = (time: string | null) => (time ? `${time.slice(11, 16)} UTC` : 'unknown');

export function addAurora(map: MapLibreMap): void {
  const title = 'Aurora';
  const source = 'NOAA SWPC OVATION';
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let on = false;
  let data: Aurora | null = null;
  let grid: Uint8Array | null = null;
  let lines: ReturnType<typeof contourFeatures> | null = null;
  let shells: ShellLayer | null = null;
  let refresh = 0;
  let frames = 0;
  let meta: HTMLElement | null = null;

  const button = document.createElement('button');
  button.id = 'aurora';
  button.type = 'button';

  const legend = document.createElement('aside');
  legend.id = 'aurora-legend';
  legend.hidden = true;
  legend.setAttribute('aria-label', 'Aurora legend');
  legend.innerHTML = `
    <h2>AURORA</h2>
    <div class="aurora-badges"><b data-k="kp">Kp —</b><b class="storm" data-k="storm" hidden></b></div>
    <p data-k="time">Loading forecast</p>
    <div class="aurora-scale"><i></i><div><span style="bottom:100%">300 km</span><span style="bottom:25%">150 km</span><span style="bottom:0">100 km</span></div></div>
    <p class="aurora-edge">HF / GNSS risk edge</p>
    <p data-k="flat" hidden>Glow shows on the 3D globe</p>`;
  document.body.append(legend);
  const part = (key: string) => legend.querySelector<HTMLElement>(`[data-k="${key}"]`)!;

  function status(text: string, failed = false): void {
    button.textContent = on ? 'ON' : 'OFF';
    button.className = !on ? 'data-toggle-btn' : `data-toggle-btn active ${failed ? 'feed-unavailable' : 'feed-nominal'}`;
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', `${title}: ${on ? 'ON' : 'OFF'}`);
    if (meta) meta.textContent = text;
  }

  function describe(): void {
    if (!data) return;
    part('kp').textContent = data.kp === null ? 'Kp —' : `Kp ${data.kp.toFixed(1)}`;
    part('storm').textContent = data.stormScale ?? '';
    part('storm').hidden = !data.stormScale;
    part('time').textContent = `Forecast for ${utc(data.forecastTime)}`;
  }

  /** The sources and layers: added now, and again if a new look wipes them. */
  function ensure(): void {
    if (!on || !grid || !lines) return;
    try {
      // Under the map's labels, where there are any.
      const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
      const day = map.getContainer().dataset.look === 'white';
      if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: 'geojson', data: lines, attribution: 'Aurora: NOAA SWPC' });
      if (!map.getLayer(LINES)) {
        map.addLayer({
          id: LINES, type: 'line', source: SOURCE, filter: ['==', ['get', 'kind'], 'level'],
          paint: {
            'line-color': day ? '#06603a' : '#8dffc8',
            'line-width': 1,
            'line-opacity': ['match', ['get', 'level'], 10, 0.4, 30, 0.6, 0.85],
            'line-dasharray': [3, 3],
          },
        }, before);
      }
      if (!map.getLayer(EDGE)) {
        map.addLayer({
          id: EDGE, type: 'line', source: SOURCE, filter: ['==', ['get', 'kind'], 'edge'],
          paint: { 'line-color': day ? '#b86e00' : '#ffb020', 'line-width': 1.8 },
        }, before);
      }
      if (!map.getLayer(SHELLS_ID)) {
        shells?.dispose();
        shells = createShellLayer(map, !still);
        map.addLayer(shells, before);
        shells.setGrid(grid);
      }
    } catch {
      // The style is still loading: 'style.load' calls this again.
    }
  }

  function remove(): void {
    for (const id of [SHELLS_ID, EDGE, LINES]) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    shells?.dispose();
    shells = null;
  }

  async function load(): Promise<void> {
    try {
      const res = await fetch('/api/aurora', { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`aurora ${res.status}`);
      const body = (await res.json()) as Aurora;
      const next = decodeGrid(body.gridBase64);
      if (!on) return;
      data = body;
      grid = next;
      lines = contourFeatures(next);
      map.getSource<GeoJSONSource>(SOURCE)?.setData(lines);
      shells?.setGrid(next);
      ensure();
      describe();
      status(`Observed ${utc(body.observationTime)} · ${source}`);
    } catch (error) {
      console.warn('[aurora]', error);
      if (!on) return;
      status(`Feed problem, retrying · ${source}`, true);
      if (!data) part('time').textContent = 'Forecast unavailable';
    }
  }

  button.addEventListener('click', () => {
    on = !on;
    legend.hidden = !on;
    window.clearInterval(refresh);
    window.clearInterval(frames);
    if (on) {
      status(`Loading · ${source}`);
      part('time').textContent = 'Loading forecast';
      void load();
      refresh = window.setInterval(() => {
        if (!document.hidden) void load();
      }, REFRESH_MS);
      // The drifting curtains need new frames; only while there are shells to see.
      if (!still) {
        frames = window.setInterval(() => {
          if (shells && !document.hidden && map.getProjection()?.type !== 'mercator' && map.getZoom() < FADE_ZOOM[1]) map.triggerRepaint();
        }, FRAME_MS);
      }
      return;
    }
    status(source);
    remove();
    data = grid = lines = null;
  });

  queueMicrotask(() => {
    const list = document.getElementById('data-toggles');
    if (!list) return;
    const row = document.createElement('div');
    row.className = 'data-toggle-row';
    row.innerHTML = `<div class="data-toggle-top"><div class="data-toggle-left"><span class="data-icon" aria-hidden="true">🌌</span><span class="data-name">${title}</span></div><div class="data-toggle-right"></div></div><div class="data-toggle-meta"></div>`;
    row.querySelector('.data-toggle-right')!.append(button);
    meta = row.querySelector<HTMLElement>('.data-toggle-meta');
    list.append(row);
    status(source);
  });

  map.on('style.load', ensure);
  map.on('render', () => {
    if (on) part('flat').hidden = map.getProjection()?.type !== 'mercator';
  });
}
