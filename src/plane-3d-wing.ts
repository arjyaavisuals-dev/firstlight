// The wing view: a passenger's window seat, looking back and out over the wing.
//
// The map camera sits at the plane's height looking the same way, and the aircraft is drawn over
// it at life size from an eye just outside the fuselage. Drawing it with its own camera keeps the
// near wing from being cut off by the map's near plane. The eye is attached to the plane, so the
// wing stays put in the window and a bank moves the horizon instead.
//
// Santa has no window: for him this is a side-on view of the whole team, from far enough out to fit it.
import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl';
import type * as ThreeNS from 'three';
import './plane-3d-wing.css';
import { planCamera, yawForHeading, type CameraPlan, type Look, type Pose } from './plane-3d-camera';
import { buildModel, type Built, type ModelEntry } from './plane-3d-models';
import { SANTA_FILE } from './santa';

const LAYER_ID = 'plane-3d-wing';
const DEG = Math.PI / 180;
/** MapLibre's vertical field of view, so the wing and the ground share one lens. */
const FOV_DEG = 36.87;
/** Degrees from the nose to the middle of the window. */
const WINDOW_YAW_DEG = 115;
const LOOK_DOWN_DEG = 13;
/** How far the head turns from the middle of the window. */
export const WING_MAX_TURN_DEG = 40;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Sun = { azimuthDeg: number; elevationDeg: number; color: string; power: number; ambient: number };

export type WingFrame = {
  pose: Pose;
  eyeAltM: number;
  viewportH: number;
  look: Look;
  bankDeg: number;
  model: ModelEntry | null;
  /** False until the model list has been read. */
  ready: boolean;
  sun: Sun | null;
  /** No cabin shake, for people who ask for less motion. */
  still: boolean;
};

/** Where the window is and where the wingtip is, in the model's own frame: nose +X, up +Y, right +Z. */
function survey(THREE: typeof ThreeNS, object: ThreeNS.Object3D, side: number) {
  object.rotation.set(0, 0, 0);
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const length = box.max.x - box.min.x;
  const mid = box.getCenter(new THREE.Vector3());
  const seatX = mid.x + 0.14 * length;
  const v = new THREE.Vector3();
  const tip = new THREE.Vector3(mid.x, mid.y, mid.z);
  let low = Infinity;
  let high = -Infinity;
  object.traverse(node => {
    const mesh = node as ThreeNS.Mesh;
    const points = mesh.isMesh ? mesh.geometry.getAttribute('position') : null;
    if (!points) return;
    for (let i = 0; i < points.count; i++) {
      v.fromBufferAttribute(points, i).applyMatrix4(mesh.matrixWorld);
      if (side * v.z > side * tip.z) tip.copy(v);
      // A slice through the fuselage at the seat.
      if (Math.abs(v.x - seatX) < 0.05 * length && Math.abs(v.z - mid.z) < 0.02 * length) {
        low = Math.min(low, v.y);
        high = Math.max(high, v.y);
      }
    }
  });
  const found = high > low;
  const radius = clamp(found ? (high - low) / 2 : 0.05 * length, 0.03 * length, 0.075 * length);
  const centre = found ? (high + low) / 2 : mid.y;
  const eye = new THREE.Vector3(seatX, centre + 0.55 * radius, mid.z + side * (1.15 * radius + 0.15));
  return { eye, tip };
}

/** The cabin round the window. The glass is clipped to the opening; the seat stands in front of the wall. */
function cabin(): HTMLElement {
  const pane = document.createElement('div');
  pane.className = 'p3d-window';
  pane.setAttribute('aria-hidden', 'true');
  pane.innerHTML = `
    <div class="p3d-glass">
      <div class="p3d-frost"></div>
      <div class="p3d-reflect"></div>
      <div class="p3d-breather"></div>
      <div class="p3d-shade"></div>
    </div>
    <div class="p3d-seat"></div>`;
  return pane;
}

export function createWingView(map: MapLibreMap) {
  let side: 1 | -1 = 1;
  let now: WingFrame | null = null;
  let yawRel = 0;
  let lookDown = LOOK_DOWN_DEG;
  let pane: HTMLElement | null = null;

  const makeLayer = (): CustomLayerInterface => {
    let gone = false;
    let draw: (() => void) | null = null;
    let dispose = () => {};
    return {
      id: LAYER_ID,
      type: 'custom',
      renderingMode: '3d',
      onAdd(m, gl) {
        void import('three').then(THREE => {
          if (gone) return;
          const renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
          renderer.autoClear = false;
          renderer.toneMapping = THREE.ACESFilmicToneMapping;
          renderer.toneMappingExposure = 1.15;
          const scene = new THREE.Scene();
          const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.2, 800);
          const sky = new THREE.HemisphereLight(0xdde8ff, 0x2a3340, 1.5);
          const sun = new THREE.DirectionalLight(0xffffff, 2.4);
          // The wingtip lights: a steady green (right) or red (left), and the white strobe.
          const bulb = new THREE.SphereGeometry(0.11, 10, 8);
          const nav = new THREE.Mesh(bulb, new THREE.MeshBasicMaterial({ toneMapped: false }));
          const strobe = new THREE.Mesh(bulb, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
          strobe.scale.setScalar(1.8);
          scene.add(sky, sun, nav, strobe);
          let built: Built | null = null;
          let wanted = '';
          let spot: ReturnType<typeof survey> | null = null;
          let spotSide = 0;
          const up = new THREE.Vector3(0, 1, 0);
          const dir = new THREE.Vector3();

          draw = () => {
            const f = now;
            if (!f || !f.ready) return;
            const key = f.model ? `${f.model.file}|${f.model.lengthM}|${f.model.nose}` : 'placeholder';
            if (key !== wanted) {
              wanted = key;
              if (built) scene.remove(built.object);
              built?.dispose();
              built = null;
              spot = null;
              void buildModel(THREE, f.model).then(next => {
                if (gone || key !== wanted) {
                  next.dispose();
                  return;
                }
                built = next;
                spot = null;
                scene.add(next.object);
                m.triggerRepaint();
              });
            }
            if (!built) return;
            if (!spot || spotSide !== side) {
              spot = survey(THREE, built.object, side);
              spotSide = side;
              nav.material.color.set(side > 0 ? 0x2bff77 : 0xff3b30);
            }
            if (f.sun) {
              const az = f.sun.azimuthDeg * DEG;
              const el = Math.max(f.sun.elevationDeg, 2) * DEG;
              sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
              sun.color.set(f.sun.color);
              sun.intensity = f.sun.power;
              sky.color.set(f.sun.color);
              sky.intensity = f.sun.ambient;
            }
            const santa = f.model?.file === SANTA_FILE;
            const aspect = gl.drawingBufferWidth / Math.max(1, gl.drawingBufferHeight);
            if (santa) {
              // Far enough to the side that the whole team fits, further on an upright screen.
              const away = Math.max(15, 20 / aspect);
              spot.eye.set(0, away * Math.tan(LOOK_DOWN_DEG * DEG), side * away);
              (built.object.userData.update as (t: number) => void)(performance.now() / 1000);
              m.triggerRepaint();
            }
            nav.visible = !santa;
            const yaw = yawForHeading(f.pose.headingDeg);
            built.object.rotation.set(0, yaw, 0);
            nav.position.copy(spot.tip).applyAxisAngle(up, yaw);
            strobe.position.copy(nav.position);
            strobe.visible = !santa && performance.now() % 1300 < 70;
            camera.position.copy(spot.eye).applyAxisAngle(up, yaw);
            const d = lookDown * DEG;
            const r = yawRel * DEG;
            dir.set(Math.cos(d) * Math.cos(r), -Math.sin(d), Math.cos(d) * Math.sin(r)).applyAxisAngle(up, yaw);
            camera.lookAt(dir.add(camera.position));
            camera.aspect = aspect;
            camera.updateProjectionMatrix();
            renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
            renderer.resetState();
            // The wing is nearer than anything on the map.
            renderer.clearDepth();
            renderer.render(scene, camera);
            renderer.resetState();
          };
          dispose = () => {
            built?.dispose();
            bulb.dispose();
            nav.material.dispose();
            strobe.material.dispose();
            renderer.dispose();
          };
          m.triggerRepaint();
        });
      },
      onRemove() {
        gone = true;
        draw = null;
        dispose();
      },
      render() {
        draw?.();
      },
    };
  };

  return {
    /** Move to the window on the other side. */
    flip(): void {
      side = side > 0 ? -1 : 1;
    },

    /** Draw this frame and say where the map camera goes. */
    frame(f: WingFrame): CameraPlan {
      now = f;
      const t = performance.now() / 1000;
      // A light, uneven cabin shake.
      const shake = f.still ? 0 : Math.sin(t * 7.3) * 0.05 + Math.sin(t * 13.1) * 0.03;
      const santa = f.model?.file === SANTA_FILE;
      // Santa is looked at from the side, back toward him; a window looks out and back.
      yawRel = side * (santa ? -90 : WINDOW_YAW_DEG) + clamp(f.look.yawDeg, -WING_MAX_TURN_DEG, WING_MAX_TURN_DEG);
      lookDown = clamp(LOOK_DOWN_DEG - f.look.pitchDeg + (santa ? 0 : f.bankDeg * Math.sin(yawRel * DEG) + shake), 5, 60);
      try {
        if (!map.getLayer(LAYER_ID)) map.addLayer(makeLayer());
      } catch {
        /* the style is being replaced: the next frame tries again */
      }
      if (!pane && !santa) {
        pane = cabin();
        document.body.append(pane);
        document.body.classList.add('p3d-wing');
      }
      if (pane) {
        // The seat in front is toward the nose: on the left at a right-hand window.
        pane.dataset.side = side > 0 ? 'right' : 'left';
        // The cabin is lit by the day outside, and frost forms on the glass at cruising height.
        pane.style.setProperty('--day', clamp(((f.sun?.ambient ?? 1.5) - 0.35) / 1.15, 0, 1).toFixed(2));
        pane.style.setProperty('--frost', clamp((f.pose.altM - 6000) / 4000, 0, 1).toFixed(2));
      }
      return planCamera({
        lng: f.pose.lng,
        lat: f.pose.lat,
        altM: f.eyeAltM,
        bearingDeg: f.pose.headingDeg + yawRel,
        pitchDeg: 90 - lookDown,
        viewportH: f.viewportH,
      });
    },

    stop(): void {
      now = null;
      pane?.remove();
      pane = null;
      document.body.classList.remove('p3d-wing');
      try {
        if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
      } catch {
        /* the style is being replaced */
      }
    },
  };
}
