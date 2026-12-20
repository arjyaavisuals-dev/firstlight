/* Runs God's Eye View's post-process shaders over the map.
   The shaders are written for Cesium's post-process stages; this is the small host they need:
   each map frame is copied (over the space picture) into a texture, the filter's shader draws it
   back on a canvas that sits straight above the map canvas, and the map's own markers and
   popups stay above that. Nothing else in the page is touched, and with no filter on, no
   copy is made at all. */
import { FILTER_LABELS, SHADERS, type FilterId, type FilterShader } from './registry';

export type FilterEngine = {
  /** False when the browser has no WebGL 2: the filters cannot run. */
  readonly supported: boolean;
  get(): FilterId;
  set(id: FilterId): void;
  /** Call at the end of every map frame, while the map's drawing is still on its canvas. */
  draw(): void;
};

type Options = {
  /** The map's canvas. */
  source: HTMLCanvasElement;
  /** Asks the map for one more frame. */
  repaint: () => void;
  /** The picture behind the map, drawn like CSS `center / cover` under it. */
  background: string;
};

const VERTEX = `#version 300 es
out vec2 v_textureCoordinates;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_textureCoordinates = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** The names the shaders take from Cesium, given here. */
const PRELUDE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform float czm_pixelRatio;
out vec4 out_FragColor;
`;

type Program = { program: WebGLProgram; location(name: string): WebGLUniformLocation | null };
type Compiled = {
  shader: FilterShader;
  main: Program;
  passes: Program[];
  params: Record<string, number>;
};
type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer };

const FADE_OUT_MS = 180;
const FADE_IN_MS = 320;

const easeInOut = (t: number): number => t * t * (3 - 2 * t);

export function createFilterEngine(options: Options): FilterEngine {
  const { source, repaint } = options;

  const overlay = document.createElement('canvas');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText =
    'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;display:none;';
  const gl = overlay.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });

  const none: FilterEngine = { supported: false, get: () => 'normal', set: () => {}, draw: () => {} };
  if (!gl) return none;

  // Straight above the map canvas, below the markers and popups the map adds after it.
  source.after(overlay);

  /* ── The picture the filter reads: space, then the map ── */

  const background = new Image();
  let backgroundReady = false;
  background.onload = () => {
    backgroundReady = true;
    backdropSize = '';
  };
  background.src = options.background;

  const backdrop = document.createElement('canvas');
  const backdropContext = backdrop.getContext('2d');
  const composite = document.createElement('canvas');
  const compositeContext = composite.getContext('2d');
  if (!backdropContext || !compositeContext) return none;
  let backdropSize = '';

  function paintBackdrop(w: number, h: number): void {
    const key = `${w}x${h}`;
    if (key === backdropSize) return;
    backdropSize = key;
    backdrop.width = w;
    backdrop.height = h;
    backdropContext!.fillStyle = '#02020a';
    backdropContext!.fillRect(0, 0, w, h);
    if (!backgroundReady || !background.naturalWidth) return;
    const scale = Math.max(w / background.naturalWidth, h / background.naturalHeight);
    const dw = background.naturalWidth * scale;
    const dh = background.naturalHeight * scale;
    backdropContext!.drawImage(background, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }

  /* ── WebGL ── */

  function compile(type: number, text: string): WebGLShader | null {
    const shader = gl!.createShader(type);
    if (!shader) return null;
    gl!.shaderSource(shader, text);
    gl!.compileShader(shader);
    if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {
      console.warn('[filters]', gl!.getShaderInfoLog(shader));
      gl!.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function link(fragment: string): Program | null {
    const vs = compile(gl!.VERTEX_SHADER, VERTEX);
    const fs = compile(gl!.FRAGMENT_SHADER, PRELUDE + fragment);
    if (!vs || !fs) return null;
    const program = gl!.createProgram();
    if (!program) return null;
    gl!.attachShader(program, vs);
    gl!.attachShader(program, fs);
    gl!.linkProgram(program);
    gl!.deleteShader(vs);
    gl!.deleteShader(fs);
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) {
      console.warn('[filters]', gl!.getProgramInfoLog(program));
      gl!.deleteProgram(program);
      return null;
    }
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      location(name) {
        if (!cache.has(name)) cache.set(name, gl!.getUniformLocation(program, name));
        return cache.get(name) ?? null;
      },
    };
  }

  const compiled = new Map<string, Compiled | null>();

  function compiledFor(id: Exclude<FilterId, 'normal'>): Compiled | null {
    if (compiled.has(id)) return compiled.get(id) ?? null;
    const shader = SHADERS[id];
    const main = link(shader.fragmentShader);
    const passes = (shader.passes ?? []).map(pass => link(pass.fragmentShader));
    let result: Compiled | null = null;
    if (main && passes.every((p): p is Program => p !== null)) {
      const params = Object.fromEntries(Object.entries(shader.uniforms).map(([key, meta]) => [key, meta.default]));
      result = { shader, main, passes, params };
    } else {
      console.warn(`[filters] ${FILTER_LABELS[id]} could not be built`);
    }
    compiled.set(id, result);
    return result;
  }

  function texture(w: number, h: number, data: boolean): WebGLTexture {
    const t = gl!.createTexture()!;
    gl!.bindTexture(gl!.TEXTURE_2D, t);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.NEAREST);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.NEAREST);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    if (!data) gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, w, h, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
    return t;
  }

  const input = texture(1, 1, false);
  let inputW = 0;
  let inputH = 0;
  let targets: Target[] = [];
  let targetW = 0;
  let targetH = 0;

  function ensureTargets(w: number, h: number, count: number): void {
    if (targetW === w && targetH === h && targets.length >= count) return;
    for (const t of targets) {
      gl!.deleteTexture(t.texture);
      gl!.deleteFramebuffer(t.framebuffer);
    }
    targets = [];
    for (let i = 0; i < count; i++) {
      const t = texture(w, h, false);
      const framebuffer = gl!.createFramebuffer()!;
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, framebuffer);
      gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, t, 0);
      targets.push({ texture: t, framebuffer });
    }
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    targetW = w;
    targetH = h;
  }

  function setFloat(program: Program, name: string, value: number): void {
    const at = program.location(name);
    if (at) gl!.uniform1f(at, value);
  }

  function setCommon(program: Program, w: number, h: number, seconds: number, intensity: number): void {
    const dims = program.location('colorTextureDimensions');
    if (dims) gl!.uniform2f(dims, w, h);
    setFloat(program, 'czm_pixelRatio', w / Math.max(1, source.clientWidth));
    setFloat(program, 'time', seconds);
    setFloat(program, 'intensity', intensity);
    const sampler = program.location('colorTexture');
    if (sampler) gl!.uniform1i(sampler, 0);
  }

  /* ── State ── */

  let active: FilterId = 'normal';
  let intensity = 0;
  let run = 0;
  let clock = 0;

  function show(): boolean {
    return active !== 'normal' && intensity > 0.001;
  }

  function syncClock(): void {
    const hz = active === 'normal' ? 0 : (SHADERS[active].timeHz ?? 0);
    window.clearInterval(clock);
    clock = 0;
    // The map draws only when something changes: the grain and haze need a frame at their own pace.
    if (hz > 0) clock = window.setInterval(repaint, 1000 / hz);
  }

  function tween(from: number, to: number, ms: number, mine: number, done: () => void): void {
    const start = performance.now();
    const step = (now: number): void => {
      if (mine !== run) return;
      const t = Math.min(1, (now - start) / ms);
      intensity = from + (to - from) * easeInOut(t);
      repaint();
      if (t < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  }

  function fadeIn(mine: number): void {
    syncClock();
    tween(0, 1, FADE_IN_MS, mine, () => {});
  }

  function set(id: FilterId): void {
    if (id === active && (id === 'normal' || intensity >= 0.999)) return;
    const mine = ++run;
    if (id === 'normal') {
      tween(intensity, 0, FADE_OUT_MS, mine, () => {
        active = 'normal';
        intensity = 0;
        syncClock();
        overlay.style.display = 'none';
      });
      return;
    }
    if (active === 'normal' || intensity <= 0.001) {
      active = id;
      intensity = 0;
      fadeIn(mine);
      return;
    }
    tween(intensity, 0, FADE_OUT_MS, mine, () => {
      active = id;
      intensity = 0;
      fadeIn(mine);
    });
  }

  /* ── One frame ── */

  function draw(): void {
    if (!show() || active === 'normal' || gl!.isContextLost()) {
      if (overlay.style.display !== 'none' && !show()) overlay.style.display = 'none';
      return;
    }
    const w = source.width;
    const h = source.height;
    if (!w || !h) return;
    const built = compiledFor(active);
    if (!built) return;

    if (overlay.width !== w) overlay.width = w;
    if (overlay.height !== h) overlay.height = h;
    if (composite.width !== w) composite.width = w;
    if (composite.height !== h) composite.height = h;
    paintBackdrop(w, h);
    compositeContext!.drawImage(backdrop, 0, 0);
    compositeContext!.drawImage(source, 0, 0);

    gl!.pixelStorei(gl!.UNPACK_FLIP_Y_WEBGL, true);
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, input);
    if (inputW !== w || inputH !== h) {
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, composite);
      inputW = w;
      inputH = h;
    } else {
      gl!.texSubImage2D(gl!.TEXTURE_2D, 0, 0, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, composite);
    }

    const seconds = performance.now() / 1000;
    const passes = built.shader.passes ?? [];
    ensureTargets(w, h, passes.length);

    // The extra passes first, each into its own texture.
    passes.forEach((pass, i) => {
      const program = built.passes[i];
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, targets[i].framebuffer);
      gl!.viewport(0, 0, w, h);
      gl!.useProgram(program.program);
      gl!.activeTexture(gl!.TEXTURE0);
      gl!.bindTexture(gl!.TEXTURE_2D, input);
      setCommon(program, w, h, seconds, intensity);
      for (const name of pass.uniforms) setFloat(program, name, built.params[name] ?? 0);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    });

    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, w, h);
    gl!.useProgram(built.main.program);
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, input);
    setCommon(built.main, w, h, seconds, intensity);
    for (const [name, value] of Object.entries(built.params)) setFloat(built.main, name, value);
    passes.forEach((pass, i) => {
      gl!.activeTexture(gl!.TEXTURE1 + i);
      gl!.bindTexture(gl!.TEXTURE_2D, targets[i].texture);
      const sampler = built.main.location(pass.texture);
      if (sampler) gl!.uniform1i(sampler, 1 + i);
    });
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    gl!.activeTexture(gl!.TEXTURE0);

    if (overlay.style.display !== 'block') overlay.style.display = 'block';
  }

  return { supported: true, get: () => active, set, draw };
}
