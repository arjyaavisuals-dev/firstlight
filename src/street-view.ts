// Street view: pick any point on the photorealistic city and stand there, looking up.
//
// The map's own camera is used. MapLibre places a camera by the point it looks at, so that point
// is put a short way along the line of sight, in the air when looking up.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { pickDeck, setDeckPickable } from './deck-overlay';
import { chosenProjection } from './projection';

const RAD = Math.PI / 180;
const CIRCUMFERENCE_M = 40_075_016.686;
const EYE_M = 1.7;
/** How far ahead the camera's target is. Short, or MapLibre would clip the buildings close by. */
const AHEAD_M = 120;
/** Degrees from straight down: 90 is level. */
const MIN_PITCH = 75;
const MAX_PITCH = 165;
const START_PITCH = 115;
const DEG_PER_PX = 0.2;

let standing: { lng: number; lat: number; alt: number } | null = null;
/** Where the viewer stands, or null outside street view. */
export const streetObserver = (): { lng: number; lat: number } | null => standing;

export function addStreetView(map: MapLibreMap) {
  let armed = false;
  let offered = false;
  let bearing = 0;
  let pitch = START_PITCH;
  /** Puts the map back as it was. */
  let restore: (() => void) | null = null;

  const button = document.createElement('button');
  button.type = 'button';
  button.hidden = true;
  button.style.cssText =
    'position:fixed;left:50%;top:calc(env(safe-area-inset-top, 0px) + 72px);transform:translateX(-50%);z-index:20;' +
    'padding:9px 16px;border:1px solid #45cfe0;border-radius:999px;background:rgba(12,22,28,.88);color:#e4eef1;' +
    'font:600 12px "JetBrains Mono",ui-monospace,monospace;cursor:pointer;';
  document.body.append(button);

  function label(): void {
    button.hidden = !(offered || standing);
    button.textContent = standing ? 'Exit street view (Esc)' : armed ? 'Click a spot to stand there · Cancel' : 'Look up from the street';
  }

  /** Places the camera and paints the sky above the horizon. */
  function aim(): void {
    if (!standing) return;
    const { lng, lat, alt } = standing;
    const height = map.getCanvas().clientHeight;
    const along = AHEAD_M * Math.sin(pitch * RAD);
    const center: [number, number] = [
      lng + (along * Math.sin(bearing * RAD)) / (111_320 * Math.cos(lat * RAD)),
      lat + (along * Math.cos(bearing * RAD)) / 111_320,
    ];
    // MapLibre's camera is 1.5 viewport heights from its target, in 512 px tiles.
    const zoom = Math.log2((1.5 * height * CIRCUMFERENCE_M * Math.cos(center[1] * RAD)) / (512 * AHEAD_M));
    const camera = { center, zoom, bearing, pitch, elevation: alt - AHEAD_M * Math.cos(pitch * RAD) };
    map.jumpTo(camera as Parameters<MapLibreMap['jumpTo']>[0]);
    const fov = (map as unknown as { transform: { fov?: number } }).transform.fov ?? 36.87;
    const horizon = 50 + (50 * Math.tan((pitch - 90) * RAD)) / Math.tan((fov * RAD) / 2);
    map.getContainer().style.background = `linear-gradient(to bottom, #1d5cb8 0%, #5e9fe6 ${horizon * 0.6}%, #cfe6fb ${horizon}%, #6b6f72 ${horizon}%)`;
  }

  function enter(lng: number, lat: number, ground: number): void {
    const before = {
      center: map.getCenter(),
      zoom: map.getZoom(),
      bearing: map.getBearing(),
      pitch: map.getPitch(),
      maxZoom: map.getMaxZoom(),
      maxPitch: map.getMaxPitch(),
      terrain: map.getTerrain,
    };
    window.dispatchEvent(new Event('stop-spin'));
    map.stop();
    const handlers = [map.dragPan, map.scrollZoom, map.boxZoom, map.doubleClickZoom, map.keyboard, map.touchZoomRotate, map.dragRotate, map.touchPitch].filter(h => h.isEnabled());
    for (const h of handlers) h.disable();
    map.setProjection({ type: 'mercator' });
    map.setMaxZoom(22);
    map.setMaxPitch(170);
    map.setCenterClampedToGround(false);
    // deck.gl follows the camera's height only when the map says it has terrain.
    map.getTerrain = (() => ({ source: 'street-view', exaggeration: 1 })) as unknown as MapLibreMap['getTerrain'];

    const surface = map.getCanvasContainer();
    const touchAction = surface.style.touchAction;
    surface.style.touchAction = 'none';
    let last: { id: number; x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      last = { id: e.pointerId, x: e.clientX, y: e.clientY };
      surface.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!last || e.pointerId !== last.id) return;
      bearing = (bearing - (e.clientX - last.x) * DEG_PER_PX + 360) % 360;
      pitch = Math.min(MAX_PITCH, Math.max(MIN_PITCH, pitch + (e.clientY - last.y) * DEG_PER_PX));
      last = { id: e.pointerId, x: e.clientX, y: e.clientY };
      aim();
    };
    const up = () => {
      last = null;
    };
    surface.addEventListener('pointerdown', down);
    surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerup', up);
    surface.addEventListener('pointercancel', up);
    map.on('resize', aim);

    restore = () => {
      surface.removeEventListener('pointerdown', down);
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerup', up);
      surface.removeEventListener('pointercancel', up);
      surface.style.touchAction = touchAction;
      map.off('resize', aim);
      map.getTerrain = before.terrain;
      map.setCenterClampedToGround(true);
      const { center, zoom, pitch: was, bearing: turned } = before;
      map.jumpTo({ center, zoom, pitch: was, bearing: turned, elevation: 0 } as Parameters<MapLibreMap['jumpTo']>[0]);
      map.setMaxZoom(before.maxZoom);
      map.setMaxPitch(before.maxPitch);
      map.setProjection({ type: chosenProjection() });
      for (const h of handlers) h.enable();
      map.getContainer().style.background = '';
    };

    bearing = before.bearing;
    pitch = START_PITCH;
    standing = { lng, lat, alt: ground + EYE_M };
    aim();
    label();
  }

  const pick = (e: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } }) => {
    armed = false;
    map.getCanvas().style.cursor = '';
    // The point on the buildings or street itself; failing that, the point on the flat map.
    const hit = pickDeck(e.point.x, e.point.y);
    setDeckPickable('city3d', false);
    if (hit && hit.length > 2) enter(hit[0], hit[1], hit[2]);
    else enter(e.lngLat.lng, e.lngLat.lat, 0);
  };

  function disarm(): void {
    if (!armed) return;
    armed = false;
    map.off('click', pick);
    map.getCanvas().style.cursor = '';
    setDeckPickable('city3d', false);
    label();
  }

  function exit(): void {
    disarm();
    if (!standing) return;
    standing = null;
    restore?.();
    restore = null;
    label();
  }

  button.addEventListener('click', () => {
    if (standing) return exit();
    if (armed) return disarm();
    armed = true;
    setDeckPickable('city3d', true);
    map.getCanvas().style.cursor = 'crosshair';
    map.once('click', pick);
    label();
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') exit();
  });
  // A new look arrives as a globe: flatten it again, once everyone else has had their say.
  map.on('style.load', () => {
    window.setTimeout(() => {
      if (!standing) return;
      map.setProjection({ type: 'mercator' });
      aim();
    });
  });

  return {
    exit,
    /** Whether the city is there to stand in. */
    offer(ready: boolean): void {
      offered = ready;
      if (!ready) disarm();
      label();
    },
  };
}
