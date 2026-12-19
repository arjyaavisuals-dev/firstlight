// The 3D view of the International Space Station: a full-screen scene of the station over a
// slowly turning Earth. It is its own three.js scene on top of the map, not a map layer.
//
// Units: Earth's radius is 1. The station flies its real orbit (iss-orbit.ts), but it is drawn
// about four times its true size, or it would be a speck. The Earth turns at DISPLAY_DEG_S, far
// faster than the real 0.004 degrees a second, so the turn can be seen.
import type * as ThreeNS from 'three';
import { EARTH_KM, earthAngle, groundAt, inertialAt, type Orbit, type Vec } from './iss-orbit';

type Three = typeof ThreeNS;
type GLTFLoaderClass = typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader;

export type Iss3D = { setOrbit(orbit: Orbit): void; close(): void };

const MODEL_URL = '/models/aircraft/iss.glb';
const EARTH_TEXTURE = 'https://cdn.jsdelivr.net/npm/three-globe@2.31.0/example/img/earth-blue-marble.jpg';
const DISPLAY_DEG_S = 2;
/** How long the station is drawn across, in Earth radii (about 400 km). */
const MODEL_SPAN = 0.06;

let three: Promise<{ T: Three; GLTFLoader: GLTFLoaderClass }> | null = null;
const loadThree = () =>
  (three ??= Promise.all([import('three'), import('three/examples/jsm/loaders/GLTFLoader.js')]).then(([T, g]) => ({ T: T as Three, GLTFLoader: g.GLTFLoader })));

/** The star frame (x to the equinox, z north) as scene axes (y up). */
const toScene = (v: Vec, k = 1): [number, number, number] => [v[0] * k, v[2] * k, -v[1] * k];

/** An Earth drawn with canvas lines, for when the picture of it will not load. */
function fallbackEarth(T: Three) {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 1024;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#0b2a4a');
  grad.addColorStop(0.5, '#0f4c7a');
  grad.addColorStop(1, '#0b2a4a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 2048, 1024);
  g.strokeStyle = 'rgba(160, 220, 255, 0.35)';
  g.lineWidth = 2;
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = ((lon + 180) / 360) * 2048;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 1024);
    g.stroke();
  }
  for (let lat = -90; lat <= 90; lat += 15) {
    const y = ((90 - lat) / 180) * 1024;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(2048, y);
    g.stroke();
  }
  g.strokeStyle = 'rgba(255, 255, 255, 0.7)';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(0, 512);
  g.lineTo(2048, 512);
  g.moveTo(1024, 0);
  g.lineTo(1024, 1024);
  g.stroke();
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

export function openIss3D(initial: Orbit, onClosed: () => void): Iss3D {
  let orbit = initial;
  let closed = false;
  let raf = 0;
  const cleanups: (() => void)[] = [];

  const root = document.createElement('div');
  root.id = 'iss3d';
  root.setAttribute('role', 'dialog');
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
  closeBtn.textContent = 'Close';
  const hint = document.createElement('div');
  hint.className = 'iss3d-hint';
  hint.textContent = 'Drag to look around · scroll to zoom · Esc to close';
  root.append(bar, closeBtn, hint);
  document.body.append(root);

  const close = () => {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    for (const c of cleanups.reverse()) {
      try {
        c();
      } catch {
        /* nothing left to free */
      }
    }
    root.remove();
    onClosed();
  };
  closeBtn.addEventListener('click', close);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  cleanups.push(() => window.removeEventListener('keydown', onKey));

  void loadThree()
    .then(({ T, GLTFLoader }) => {
      if (closed) return;
      run(T, GLTFLoader);
    })
    .catch(e => {
      console.warn('[iss-3d]', e);
      hint.textContent = 'The 3D view could not start.';
    });

  function run(T: Three, Loader: GLTFLoaderClass) {
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x02040a);
    root.prepend(renderer.domElement);
    cleanups.push(() => {
      renderer.dispose();
      renderer.domElement.remove();
    });

    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(50, 1, 0.002, 400);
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

    // Stars.
    const starPos = new Float32Array(1800 * 3);
    for (let i = 0; i < 1800; i++) {
      const u = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const r = 150 + Math.random() * 50;
      const s = Math.sqrt(1 - u * u);
      starPos.set([r * s * Math.cos(a), r * u, r * s * Math.sin(a)], i * 3);
    }
    const starGeo = new T.BufferGeometry();
    starGeo.setAttribute('position', new T.BufferAttribute(starPos, 3));
    scene.add(new T.Points(starGeo, new T.PointsMaterial({ color: 0xffffff, size: 0.8, sizeAttenuation: false })));

    // Light: the sun from one side, and a little all round so the night side is not black.
    const sun = new T.DirectionalLight(0xffffff, 3);
    sun.position.set(5, 2, 3);
    scene.add(sun, new T.AmbientLight(0x6f87a8, 0.55));

    // Earth. Its picture loads from a CDN; the line drawing stands in until then, and stays if it fails.
    const earthMat = new T.MeshStandardMaterial({ map: fallbackEarth(T), roughness: 1, metalness: 0 });
    const earth = new T.Mesh(new T.SphereGeometry(1, 96, 64), earthMat);
    scene.add(earth);
    const loader = new T.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(
      EARTH_TEXTURE,
      tex => {
        if (closed) return tex.dispose();
        tex.colorSpace = T.SRGBColorSpace;
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        earthMat.map = tex;
        earthMat.needsUpdate = true;
      },
      undefined,
      () => console.warn('[iss-3d] Earth picture unavailable, drawing the plain globe')
    );

    // A thin blue edge of air.
    const air = new T.Mesh(
      new T.SphereGeometry(1.025, 64, 48),
      new T.ShaderMaterial({
        transparent: true,
        side: T.BackSide,
        blending: T.AdditiveBlending,
        depthWrite: false,
        vertexShader: 'varying vec3 n; void main(){ n = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        fragmentShader: 'varying vec3 n; void main(){ float i = pow(0.62 - dot(n, vec3(0.,0.,1.)), 3.); gl_FragColor = vec4(0.25,0.6,1.,1.) * i; }',
      })
    );
    scene.add(air);

    // The orbit, a ring in the star frame.
    const ringGroup = new T.Group();
    scene.add(ringGroup);
    const buildRing = () => {
      ringGroup.clear();
      const r = orbit.radius / EARTH_KM;
      const pts: ThreeNS.Vector3[] = [];
      for (let i = 0; i <= 180; i++) {
        const a = (i / 180) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        pts.push(new T.Vector3(...toScene([orbit.p[0] * c + orbit.d[0] * s, orbit.p[1] * c + orbit.d[1] * s, orbit.p[2] * c + orbit.d[2] * s], r)));
      }
      const geo = new T.BufferGeometry().setFromPoints(pts);
      ringGroup.add(new T.Line(geo, new T.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.45 })));
    };
    buildRing();

    // The station. A small marker stands in until the model has loaded.
    const station = new T.Group();
    const marker = new T.Mesh(new T.SphereGeometry(MODEL_SPAN * 0.12, 16, 12), new T.MeshBasicMaterial({ color: 0xffffff }));
    station.add(marker);
    scene.add(station);
    new Loader().load(
      MODEL_URL,
      gltf => {
        if (closed) return;
        const model = gltf.scene;
        const box = new T.Box3().setFromObject(model);
        const size = box.getSize(new T.Vector3());
        const centre = box.getCenter(new T.Vector3());
        const k = MODEL_SPAN / (Math.max(size.x, size.y, size.z) || 1);
        model.position.sub(centre);
        const holder = new T.Group();
        holder.add(model);
        holder.scale.setScalar(k);
        station.remove(marker);
        station.add(holder);
      },
      undefined,
      e => console.warn('[iss-3d] station model unavailable', e)
    );

    // Camera: looks at the station, from a spot that is dragged around it.
    let yaw = 0.7;
    let pitch = 0.35;
    let dist = 0.22;
    const pointers = new Map<number, { x: number; y: number }>();
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      root.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const before = Math.hypot(a.x - b.x, a.y - b.y);
        p.x = e.clientX;
        p.y = e.clientY;
        const [c, d] = [...pointers.values()];
        const after = Math.hypot(c.x - d.x, c.y - d.y);
        if (before > 0 && after > 0) dist = Math.min(6, Math.max(0.05, dist * (before / after)));
        return;
      }
      p.x = e.clientX;
      p.y = e.clientY;
      yaw -= dx * 0.006;
      pitch = Math.min(1.5, Math.max(-1.2, pitch + dy * 0.006));
    };
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      dist = Math.min(6, Math.max(0.05, dist * Math.exp(e.deltaY * 0.0012)));
    };
    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', up);
    root.addEventListener('wheel', wheel, { passive: false });

    const enterAt = Date.now();
    const v3 = new T.Vector3();
    let readoutAt = 0;
    const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

    const frame = () => {
      if (closed) return;
      raf = requestAnimationFrame(frame);
      try {
        const now = Date.now();
        const { p, d } = inertialAt(orbit, now);
        const r = orbit.radius / EARTH_KM;
        const [px, py, pz] = toScene(p, r);
        station.position.set(px, py, pz);
        // Nose along the direction of travel, solar panels across it, "up" away from Earth.
        const fwd = new T.Vector3(...toScene(d)).normalize();
        const upv = new T.Vector3(px, py, pz).normalize();
        const side = new T.Vector3().crossVectors(upv, fwd).normalize();
        station.matrix.makeBasis(fwd, upv, side.negate());
        station.quaternion.setFromRotationMatrix(station.matrix);

        // Earth: the real turn keeps the ground under the station; the display turn is added on top.
        earth.rotation.y = earthAngle(now) + (((now - enterAt) / 1000) * DISPLAY_DEG_S * Math.PI) / 180;

        // Camera around the station, in its own frame: behind, above, to the side.
        const cp = Math.cos(pitch);
        v3.set(0, 0, 0)
          .addScaledVector(fwd, -Math.cos(yaw) * cp)
          .addScaledVector(side, Math.sin(yaw) * cp)
          .addScaledVector(upv, Math.sin(pitch))
          .multiplyScalar(dist)
          .add(station.position);
        camera.position.copy(v3);
        camera.up.copy(upv);
        camera.lookAt(station.position);
        sun.position.set(5, 2, 3);

        if (now - readoutAt > 500) {
          readoutAt = now;
          const g = groundAt(orbit, now);
          readout.textContent = `${fmt(Math.abs(g.lat), 1)}°${g.lat >= 0 ? 'N' : 'S'} ${fmt(Math.abs(g.lon), 1)}°${g.lon >= 0 ? 'E' : 'W'} · ${fmt(g.altKm)} km`;
        }
        renderer.render(scene, camera);
      } catch (e) {
        console.warn('[iss-3d] frame', e);
      }
    };
    raf = requestAnimationFrame(frame);

    // A refresh swaps the orbit under the running scene.
    refresh = () => buildRing();
  }

  let refresh: (() => void) | null = null;

  return {
    setOrbit(next) {
      orbit = next;
      refresh?.();
    },
    close,
  };
}
