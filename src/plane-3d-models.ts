// The aircraft models for the 3D view.
//
// The models are GLB files in public/models/aircraft/, described by a manifest there
// (manifest.json, see that folder's README). A type code picks a model; a helicopter and
// anything unlisted fall back to the manifest's own entries. With no manifest, or a file that
// will not load, a plain placeholder aeroplane is drawn so the view still works.
//
// Whatever the file's own axes and size, the model that comes out is in the layer's frame:
// +X the nose, +Y up, centred on its bounding box and scaled to the length the manifest gives.
import { parseEngines, type Engine } from './engines';
import { SANTA_FILE } from './santa';
import type * as ThreeNS from 'three';

type Three = typeof ThreeNS;

/** Which way a file's own nose points. glTF's convention is +Z. */
export type Nose = '+x' | '-x' | '+z' | '-z';

/** Who made a model and under what licence: what a Creative Commons licence asks to be shown while it is used. */
export type ModelCredit = {
  title: string;
  author: string;
  license: string;
  /** Where the model came from, the author's page and the licence text: http(s) links only. */
  sourceUrl?: string;
  authorUrl?: string;
  licenseUrl?: string;
};

export type ModelEntry = {
  /** Path under /models/aircraft/. */
  file: string;
  /** The real length of the aircraft, metres: the model is scaled to it. */
  lengthM: number;
  /** The real wingspan, metres, where it matters for how close planes may fly (a wide flying wing); left out, it is taken as the length. */
  spanM?: number;
  /** Where the engines are, for contrails and exhaust glow (see engines.ts); left out, one nozzle at the tail. */
  engines?: Engine[];
  /** Whether it has an afterburner: its nozzles then glow, and flare when it speeds up. */
  burner?: boolean;
  nose: Nose;
  /** Shown on the map while the model is drawn, when the licence asks for it. */
  credit?: ModelCredit;
};

/**
 * A model the viewer can pick in the escort mission: an id to save the choice under, a name to show,
 * and the model itself (null draws the placeholder).
 */
export type ModelChoice = { id: string; label: string; entry: ModelEntry | null };

export type Manifest = {
  default: ModelEntry | null;
  helicopter: ModelEntry | null;
  types: Record<string, ModelEntry>;
  /** The planes the escort mission offers as the lead and as escorts (the manifest's "mission" section). */
  mission: { lead: ModelChoice[]; escorts: ModelChoice[] };
};

export const MODELS_DIR = '/models/aircraft';
/** The length the placeholder is drawn at, and the camera's guess until a model is known. */
export const PLACEHOLDER_LENGTH_M = 35;

const NOSES: readonly Nose[] = ['+x', '-x', '+z', '-z'];
const FALLBACK_LENGTH_M = 40;
/** Give up on a model file after this long and draw the placeholder instead. */
const LOAD_TIMEOUT_MS = 25_000;

const EMPTY: Manifest = { default: null, helicopter: null, types: {}, mission: { lead: [], escorts: [] } };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** An http(s) link, tidied, or nothing: the credit never links anywhere else. */
function httpUrl(v: unknown): string | undefined {
  try {
    const u = new URL(text(v));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** A manifest credit, or undefined if it lacks a title, an author or a licence. */
export function parseCredit(raw: unknown): ModelCredit | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const title = text(r.title);
  const author = text(r.author);
  const license = text(r.license);
  if (!title || !author || !license) return undefined;
  const credit: ModelCredit = { title, author, license };
  const sourceUrl = httpUrl(r.sourceUrl);
  const authorUrl = httpUrl(r.authorUrl);
  const licenseUrl = httpUrl(r.licenseUrl);
  if (sourceUrl) credit.sourceUrl = sourceUrl;
  if (authorUrl) credit.authorUrl = authorUrl;
  if (licenseUrl) credit.licenseUrl = licenseUrl;
  return credit;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, c => ESCAPES[c] ?? c);

/** The credit as the map's attribution line: every word escaped, and links only where the manifest gave one. */
export function creditHtml(c: ModelCredit): string {
  const link = (label: string, url?: string) =>
    url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>` : escapeHtml(label);
  return `Model: ${link(c.title, c.sourceUrl)} by ${link(c.author, c.authorUrl)}, ${link(c.license, c.licenseUrl)}`;
}

/** A manifest entry, or null if it does not describe a model file. */
export function parseEntry(raw: unknown, credits: Record<string, ModelCredit> = {}): ModelEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const file = typeof r.file === 'string' ? r.file.trim() : '';
  // The folder is the only place a file may come from.
  if (!file || file.startsWith('/') || file.includes('..') || file.includes(':') || file.includes('\\')) return null;
  const lengthM = typeof r.lengthM === 'number' && Number.isFinite(r.lengthM) && r.lengthM > 0 ? r.lengthM : FALLBACK_LENGTH_M;
  const nose = typeof r.nose === 'string' && (NOSES as readonly string[]).includes(r.nose.toLowerCase()) ? (r.nose.toLowerCase() as Nose) : '+z';
  // A credit is either written out, or the name of one in the manifest's `credits` table.
  const credit = typeof r.credit === 'string' ? credits[r.credit.trim()] : parseCredit(r.credit);
  const span = typeof r.spanM === 'number' && Number.isFinite(r.spanM) && r.spanM > 0 ? r.spanM : undefined;
  const entry: ModelEntry = { file, lengthM, nose };
  if (span !== undefined) entry.spanM = span;
  const engines = parseEngines(r.engines);
  if (engines) entry.engines = engines;
  if (r.burner === true) entry.burner = true;
  if (credit) entry.credit = credit;
  return entry;
}

/** The mission's list of models: each needs a file; id and label are the file's name where they are missing. Bad entries are dropped. */
function parseChoices(raw: unknown, credits: Record<string, ModelCredit> = {}): ModelChoice[] {
  if (!Array.isArray(raw)) return [];
  const taken = new Set<string>();
  const out: ModelChoice[] = [];
  for (const item of raw) {
    const entry = parseEntry(item, credits);
    if (!entry) continue;
    const r = item as Record<string, unknown>;
    const named = typeof r.id === 'string' ? r.id.trim().slice(0, 40) : '';
    const base = named || entry.file.replace(/^.*\//, '').replace(/\.glb$/i, '');
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 60) : id;
    out.push({ id, label, entry });
  }
  return out;
}

export function parseManifest(raw: unknown): Manifest {
  if (!raw || typeof raw !== 'object') return EMPTY;
  const r = raw as Record<string, unknown>;
  const credits: Record<string, ModelCredit> = {};
  if (r.credits && typeof r.credits === 'object') {
    for (const [name, value] of Object.entries(r.credits as Record<string, unknown>)) {
      const credit = parseCredit(value);
      if (credit) credits[name] = credit;
    }
  }
  const types: Record<string, ModelEntry> = {};
  if (r.types && typeof r.types === 'object') {
    for (const [code, value] of Object.entries(r.types as Record<string, unknown>)) {
      const entry = parseEntry(value, credits);
      if (entry) types[code.toUpperCase()] = entry;
    }
  }
  const mission = r.mission && typeof r.mission === 'object' ? (r.mission as Record<string, unknown>) : {};
  return {
    default: parseEntry(r.default, credits),
    helicopter: parseEntry(r.helicopter, credits),
    types,
    mission: { lead: parseChoices(mission.lead, credits), escorts: parseChoices(mission.escorts, credits) },
  };
}

/** What the mission offers when the manifest lists no models, or none that are usable. */
export const PLACEHOLDER_CHOICE: ModelChoice = { id: 'placeholder', label: 'Placeholder', entry: null };

/**
 * The models to offer as the lead or as escorts: the manifest's own list; or, if it has none, the
 * default airliner as the lead and the F35 (or the default) as the escort; or, with no models at all,
 * the placeholder. Never empty.
 */
export function choicesFor(m: Manifest, role: 'lead' | 'escort'): ModelChoice[] {
  const listed = role === 'lead' ? m.mission.lead : m.mission.escorts;
  if (listed.length) return listed;
  const entry = role === 'lead' ? m.default : m.types.F35 ?? m.default;
  if (!entry) return [PLACEHOLDER_CHOICE];
  return [{ id: role === 'lead' ? 'default' : 'f35', label: role === 'lead' ? 'Airliner' : 'Fighter', entry }];
}

/** The choice with this id, or the first one if there is none (a saved choice may have been removed). */
export function pickChoice<T extends { id: string }>(choices: readonly T[], id: string): T | undefined {
  return choices.find(c => c.id === id) ?? choices[0];
}

/** The model for an aircraft: its own type's, else the helicopter's or the default, else none. */
export function entryFor(m: Manifest, typeCode: string | null | undefined, helicopter: boolean): ModelEntry | null {
  const own = typeCode ? m.types[typeCode.toUpperCase()] : undefined;
  return own ?? (helicopter ? m.helicopter : null) ?? m.default;
}

/** The turn about the vertical that points a model whose nose is on `nose` along +X. */
export function noseYaw(nose: Nose): number {
  switch (nose) {
    case '+x': return 0;
    case '-x': return Math.PI;
    case '+z': return Math.PI / 2;
    case '-z': return -Math.PI / 2;
  }
}

let manifestPromise: Promise<Manifest> | null = null;

/** The manifest, fetched once; a missing or broken one is an empty manifest, not an error. */
export function loadManifest(): Promise<Manifest> {
  manifestPromise ??= fetch(`${MODELS_DIR}/manifest.json`, { cache: 'no-cache' })
    .then(async r => (r.ok ? parseManifest(await r.json()) : EMPTY))
    .catch(() => EMPTY);
  return manifestPromise;
}

export type Built = { object: ThreeNS.Object3D; dispose: () => void };

const files = new Map<string, Promise<ThreeNS.Object3D | null>>();

/** A GLB's scene, fetched once and cloned per use. null if it cannot be had. */
function loadFile(file: string): Promise<ThreeNS.Object3D | null> {
  let p = files.get(file);
  if (!p) {
    const load = (async () => {
      const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
        import('three/examples/jsm/loaders/GLTFLoader.js'),
        import('three/examples/jsm/libs/meshopt_decoder.module.js'),
      ]);
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      return (await loader.loadAsync(`${MODELS_DIR}/${file}`)).scene;
    })();
    p = Promise.race([load, new Promise<null>(resolve => setTimeout(() => resolve(null), LOAD_TIMEOUT_MS))]).catch(e => {
      console.warn(`[plane-3d] could not load ${file}`, e instanceof Error ? e.message : e);
      return null;
    }).then(scene => {
      if (!scene) files.delete(file); // a failure may be tried again later
      return scene;
    });
    files.set(file, p);
  }
  return p;
}

/** A plain aeroplane of the given length, nose along +X, for when there is no model. */
function placeholder(THREE: Three, lengthM: number): Built {
  const L = lengthM;
  const material = new THREE.MeshStandardMaterial({ color: 0xd9dee6, roughness: 0.6, metalness: 0.1 });
  const fin = new THREE.MeshStandardMaterial({ color: 0xff9500, roughness: 0.6, metalness: 0.1 });
  const geometries: ThreeNS.BufferGeometry[] = [];
  const part = (g: ThreeNS.BufferGeometry, m: ThreeNS.Material, x: number, y: number, z: number) => {
    geometries.push(g);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    return mesh;
  };
  const body = part(new THREE.CapsuleGeometry(L * 0.055, L * 0.89, 4, 16), material, 0, 0, 0);
  body.rotation.z = -Math.PI / 2; // the capsule's axis is Y: turn it to X
  const group = new THREE.Group();
  group.add(
    body,
    part(new THREE.BoxGeometry(L * 0.16, L * 0.012, L * 0.9), material, L * 0.02, -L * 0.01, 0), // wings
    part(new THREE.BoxGeometry(L * 0.09, L * 0.01, L * 0.3), material, -L * 0.42, 0, 0), // tailplane
    part(new THREE.BoxGeometry(L * 0.11, L * 0.15, L * 0.012), fin, -L * 0.41, L * 0.08, 0), // fin: the tail is the orange end
  );
  return {
    object: group,
    dispose: () => {
      geometries.forEach(g => g.dispose());
      material.dispose();
      fin.dispose();
    },
  };
}

/**
 * The model for an entry, or the placeholder if there is none or it will not load. With a `tint`
 * (a CSS colour) it is painted: every material is copied and multiplied by the tint, so the copy
 * that other planes share is left as it was.
 */
export async function buildModel(THREE: Three, entry: ModelEntry | null, o: { tint?: string | null } = {}): Promise<Built> {
  const built = await buildPlain(THREE, entry);
  return o.tint ? tinted(THREE, built, o.tint) : built;
}

/** A model whose materials are its own copies, multiplied by `tint`. */
function tinted(THREE: Three, built: Built, tint: string): Built {
  const color = new THREE.Color(tint);
  const copies: ThreeNS.Material[] = [];
  const recolor = (material: ThreeNS.Material): ThreeNS.Material => {
    const copy = material.clone();
    const paint = (copy as ThreeNS.MeshStandardMaterial).color;
    if (paint && paint.isColor) paint.multiply(color);
    copies.push(copy);
    return copy;
  };
  built.object.traverse((o: ThreeNS.Object3D) => {
    const mesh = o as ThreeNS.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(recolor) : recolor(mesh.material);
  });
  return {
    object: built.object,
    dispose: () => {
      copies.forEach(m => m.dispose());
      built.dispose();
    },
  };
}

async function buildPlain(THREE: Three, entry: ModelEntry | null): Promise<Built> {
  if (!entry) return placeholder(THREE, PLACEHOLDER_LENGTH_M);
  // Santa is built in code, not loaded from a file.
  if (entry.file === SANTA_FILE) return (await import('./scene/createSantaRig')).buildSanta();
  const scene = await loadFile(entry.file);
  if (!scene) return placeholder(THREE, entry.lengthM);

  const wrapper = new THREE.Group();
  wrapper.rotation.y = noseYaw(entry.nose);
  wrapper.add(scene.clone(true));
  const outer = new THREE.Group();
  outer.add(wrapper);
  outer.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(outer);
  const size = box.getSize(new THREE.Vector3());
  wrapper.position.sub(box.getCenter(new THREE.Vector3()));
  outer.scale.setScalar(entry.lengthM / Math.max(0.001, size.x));
  // Geometry and materials are shared between uses, so there is nothing to free.
  return { object: outer, dispose: () => {} };
}
