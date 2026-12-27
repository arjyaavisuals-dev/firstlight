// The button that sends Santa flying in the 3D view, and the flight itself: a wide circle over
// wherever the map was looking.
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Plane3D } from './plane-3d';
import { travel, type Pose } from './plane-3d-camera';
import type { ModelEntry } from './plane-3d-models';

/** Not a real file: the 3D layer and the wing view build the rig in code when they see this name. */
export const SANTA_FILE = 'santa-rig';
const SANTA: ModelEntry = { file: SANTA_FILE, lengthM: 14, spanM: 3, engines: [], nose: '+x' };

const SPEED_MS = 130;
const RADIUS_M = 12_000;
const ALT_M = 3000;

export function addSanta(view: Plane3D, map?: MapLibreMap): void {
  const style = document.createElement('style');
  style.textContent = `
    #santa-btn { position: fixed; right: 16px; top: 128px; z-index: 6; padding: 9px 14px; border-radius: 999px;
      border: 1px solid rgba(255, 205, 120, 0.6); background: rgba(90, 10, 16, 0.88); color: #ffe9c2;
      font: 600 12px/1 ui-monospace, Menlo, Consolas, monospace; letter-spacing: 1px; cursor: pointer; }
    #santa-btn.flying { top: auto; bottom: 130px; }
    body:has(#p3d:not([hidden])) #santa-btn:not(.flying) { display: none; }
    @media (max-width: 767px) { #santa-btn.flying { bottom: calc(96px + env(safe-area-inset-bottom, 0px)); right: 10px; } }`;
  document.head.append(style);

  const button = document.createElement('button');
  button.id = 'santa-btn';
  button.type = 'button';
  button.textContent = 'SANTA';
  document.body.append(button);

  const reset = () => {
    button.classList.remove('flying');
    button.textContent = 'SANTA';
  };
  window.addEventListener('plane-3d-look', event => {
    if (!(event as CustomEvent<{ open: boolean }>).detail.open) reset();
  });

  button.addEventListener('click', () => {
    if (view.isOn()) {
      view.exit();
      return;
    }
    window.dispatchEvent(new Event('stop-spin'));
    // Zoomed right out there is no particular place in view, so start over London.
    const here = map && map.getZoom() >= 4 ? map.getCenter() : { lat: 51.5, lng: -0.12 };
    const start = performance.now();
    const drive = (now: number): Pose => {
      const around = ((SPEED_MS * (now - start)) / 1000 / RADIUS_M) * (180 / Math.PI);
      const at = travel(here.lat, here.lng, around, RADIUS_M);
      return { lng: at.lng, lat: at.lat, altM: ALT_M, headingDeg: (around + 90) % 360 };
    };
    view.enter(
      { ...drive(start), speedKt: (SPEED_MS * 3600) / 1852, onGround: false, typeCode: 'SANTA', helicopter: false },
      { drive, lead: SANTA, distance: 1.35 },
    );
    if (view.isOn()) {
      button.classList.add('flying');
      button.textContent = 'LEAVE SANTA';
    }
  });
}
