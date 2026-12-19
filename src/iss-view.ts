// The ISS 3D view: the map's own camera flies to the station and drops to its height, and the
// station model is drawn in front of the map. The Earth does not turn. The camera follows the
// station, so the ground slides past beneath it at the station's real speed.
//
// The model is drawn in a transparent three.js canvas laid over the map, always at the centre,
// because the camera is always centred on the station.
import type { Map as MapLibreMap } from 'maplibre-gl';
import type * as ThreeNS from 'three';
import { groundAt, type Orbit } from './iss-orbit';

type Three = typeof ThreeNS;
type GLTFLoaderClass = typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader;

export type IssView = { setOrbit(orbit: Orbit): void; close(): void };

const MODEL_URL = '/models/aircraft/iss.glb';
const FLIGHT_MS = 5000;
const FOV_DEG = 36.87; // MapLibre's camera
/** The model is drawn this fraction of the screen's short side wide: far larger than life. */
const MODEL_FRACTION = 0.34;
const EARTH_M = 40_075_016.686;
const TILE = 512;
const MIN_ZOOM = 0.8;
const MAX_ZOOM = 18;

const rad = (d: number) => (d * Math.PI) / 180;

/** The map zoom whose camera is heightKm above the ground at this latitude. */
export function zoomForHeight(heightKm: number, lat: number, viewportHeightPx: number): number {
  const cameraDist = 0.5 / Math.tan(rad(FOV_DEG) / 2) * viewportHeightPx; // pixels
  const metersPerPixel = (heightKm * 1000) / cameraDist;
  const z = Math.log2((EARTH_M * Math.cos(rad(lat))) / (TILE * metersPerPixel));
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

/** The camera's height above the ground, km, at this zoom and latitude. */
export function heightForZoom(zoom: number, lat: number, viewportHeightPx: number): number {
  const cameraDist = 0.5 / Math.tan(rad(FOV_DEG) / 2) * viewportHeightPx;
  const metersPerPixel = (EARTH_M * Math.cos(rad(lat))) / (TILE * 2 ** zoom);
  return (metersPerPixel * cameraDist) / 1000;
}

/** Compass bearing of the ground track at time t, degrees. */
function headingAt(o: Orbit, t: number): number {
  const a = groundAt(o, t);
  const b = groundAt(o, t + 2000);
  const p1 = rad(a.lat);
  const p2 = rad(b.lat);
  const dl = rad(b.lon - a.lon);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function openIssView(map: MapLibreMap, initial: Orbit, onClosed: () => void): IssView {
  let orbit = initial;
  let closed = false;
  let following = false;
  let raf = 0;
  let modelLoaded = false;
  const cleanups: (() => void)[] = [];

  const root = document.createElement('div');
  root.id = 'iss3d';
  root.setAttribute('aria-label', 'International Space Station in 3D');
  const bar = document.createElement('div');
  bar.className = 'iss3d-bar';
  const title = document.createElement('b');
  title.textContent = 'ISS';
  const readout = document.createElement('span');
  bar.append(title, readout);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'iss3d-close';
  closeBtn.textContent = 'Exit 3D';
  root.append(bar, closeBtn);
  document.body.append(root);

  // The map stays still under the user's hands while the camera follows the station.
  const handlers = ['dragPan', 'scrollZoom', 'boxZoom', 'dragRotate', 'keyboard', 'doubleClickZoom', 'touchZoomRotate', 'touchPitch'] as const;
  const wasOn = handlers.map(h => [h, map[h].isEnabled()] as const);
  for (const h of handlers) map[h].disable();

  const hideDot = (visible: boolean) => {
    for (const id of ['iss-dot', 'iss-halo']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  };
  hideDot(false);

  const close = () => {
    if (closed) return;
    closed = true;
    following = false;
    cancelAnimationFrame(raf);
    for (const c of cleanups.reverse()) {
      try {
        c();
      } catch {
        /* nothing left to free */
      }
    }
    root.remove();
    for (const [h, was] of wasOn) if (was) map[h].enable();
    hideDot(true);
    const g = groundAt(orbit, Date.now());
    map.flyTo({ center: [g.lon, g.lat], zoom: 3.5, pitch: 0, bearing: 0, duration: 2500, essential: true });
    onClosed();
  };
  closeBtn.addEventListener('click', close);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  cleanups.push(() => window.removeEventListener('keydown', onKey));

  // Fly to the station, aiming where it will be when we arrive, at its own height, with the
  // direction of travel up the screen.
  const now0 = Date.now();
  const arrive = groundAt(orbit, now0 + FLIGHT_MS);
  const bearing = headingAt(orbit, now0 + FLIGHT_MS);
  const zoom = zoomForHeight(arrive.altKm, arrive.lat, map.getCanvas().clientHeight || window.innerHeight);
  map.stop();
  map.flyTo({ center: [arrive.lon, arrive.lat], zoom, pitch: 0, bearing, duration: FLIGHT_MS, essential: true });
  map.once('moveend', () => {
    if (!closed) following = true;
  });
  // If the flight is cut short (a style change, say), follow anyway after its time.
  const failsafe = window.setTimeout(() => {
    if (!closed) following = true;
  }, FLIGHT_MS + 1500);
  cleanups.push(() => window.clearTimeout(failsafe));

  // The model, in a transparent canvas over the map.
  let drawModel: ((bearingDeg: number) => void) | null = null;
  void Promise.all([import('three'), import('three/examples/jsm/loaders/GLTFLoader.js')])
    .then(([T, g]) => {
      if (!closed) setupScene(T as Three, g.GLTFLoader);
    })
    .catch(e => console.warn('[iss-view]', e));

  function setupScene(T: Three, Loader: GLTFLoaderClass) {
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    root.prepend(renderer.domElement);
    cleanups.push(() => {
      renderer.dispose();
      renderer.domElement.remove();
    });
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(30, 1, 0.1, 100);
    camera.position.set(0, 2.1, 1.6); // above and a little behind, so the station reads as solid
    camera.lookAt(0, 0, 0);
    const resize = () => {
      const w = Math.max(1, root.clientWidth);
      const h = Math.max(1, root.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    window.addEventListener('resize', resize);
    cleanups.push(() => window.removeEventListener('resize', resize));

    const sun = new T.DirectionalLight(0xffffff, 3.2);
    sun.position.set(2, 4, 1);
    scene.add(sun, new T.AmbientLight(0x8fa6c4, 0.9));

    const holder = new T.Group(); // turns to the direction of travel
    scene.add(holder);
    new Loader().load(
      MODEL_URL,
      gltf => {
        if (closed) return;
        const model = gltf.scene;
        const box = new T.Box3().setFromObject(model);
        const size = box.getSize(new T.Vector3());
        const centre = box.getCenter(new T.Vector3());
        const k = 1.6 / (Math.max(size.x, size.z) || 1); // the wider side spans 1.6 units
        model.position.sub(centre);
        const scaler = new T.Group();
        scaler.add(model);
        scaler.scale.setScalar(k);
        holder.add(scaler);
        modelLoaded = true;
      },
      undefined,
      e => console.warn('[iss-view] station model unavailable', e)
    );

    drawModel = bearingDeg => {
      // The screen is rotated so the track runs up it; the model's long axis is along the track.
      const rel = rad(headingAt(orbit, Date.now()) - bearingDeg);
      holder.rotation.y = -rel;
      // Size: fixed fraction of the screen, whatever the screen.
      const w = root.clientWidth;
      const h = root.clientHeight;
      const wanted = Math.min(w, h) * MODEL_FRACTION;
      // At distance |camera| a unit spans about this many pixels.
      const dist = camera.position.length();
      const pxPerUnit = h / (2 * Math.tan(rad(camera.fov) / 2) * dist);
      holder.scale.setScalar(wanted / (pxPerUnit * 1.6));
      renderer.render(scene, camera);
    };
  }

  let readoutAt = 0;
  const frame = () => {
    if (closed) return;
    raf = requestAnimationFrame(frame);
    try {
      const now = Date.now();
      if (following) {
        const g = groundAt(orbit, now);
        map.jumpTo({ center: [g.lon, g.lat] });
      }
      if (now - readoutAt > 500) {
        readoutAt = now;
        const g = groundAt(orbit, now);
        const c = map.getCenter();
        const cam = heightForZoom(map.getZoom(), c.lat, map.getCanvas().clientHeight || window.innerHeight);
        const f = (n: number) => Math.round(n).toLocaleString('en-US');
        readout.textContent = `ISS ${f(g.altKm)} km · camera ${f(cam)} km`;
      }
      // The model appears once the camera has arrived.
      if (following && modelLoaded) root.classList.add('iss3d-ready');
      drawModel?.(map.getBearing());
    } catch (e) {
      console.warn('[iss-view] frame', e);
    }
  };
  raf = requestAnimationFrame(frame);

  return {
    setOrbit(next) {
      orbit = next;
    },
    close,
  };
}
