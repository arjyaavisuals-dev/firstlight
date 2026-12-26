// A small game-style minimap for the 3D view, bottom left: a black map that turns with the plane,
// and a plane marker fixed in the middle pointing up.
//
// It listens in on the 3D view (enter and publish) and moves the plane the same way the view does,
// so the view's own code is untouched. It is a second, very small map, redrawn a few times a
// second to keep its cost low.
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import './plane-3d-minimap.css';
// The phone's data layers button, loaded here with the 3D view's other extras.
import './plane-3d-layers';
import type { Plane3D } from './plane-3d';
import type { Pose } from './plane-3d-camera';
import { createFollower, type Fix } from './plane-3d-flight';

const UPDATE_MS = 125;
const ZOOM_AIR = 10;
const ZOOM_GROUND = 13;

const STYLE: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': '#050505' } },
    { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': '#14263a' } },
    {
      id: 'border', type: 'line', source: 'omt', 'source-layer': 'boundary',
      filter: ['<=', ['get', 'admin_level'], 4],
      paint: { 'line-color': '#4a4a4a', 'line-width': 1 },
    },
    {
      id: 'road', type: 'line', source: 'omt', 'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]],
      paint: { 'line-color': '#8a8a8a', 'line-width': 1.2 },
    },
    {
      id: 'runway', type: 'line', source: 'omt', 'source-layer': 'aeroway', minzoom: 10,
      paint: { 'line-color': '#d0d0d0', 'line-width': 2 },
    },
    {
      id: 'place', type: 'symbol', source: 'omt', 'source-layer': 'place',
      filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village']]],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['match', ['get', 'class'], 'city', 13, 'town', 11, 10],
        // Where names would collide, the more important place is kept.
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 20],
      },
      paint: { 'text-color': '#e8e8e8', 'text-halo-color': '#000000', 'text-halo-width': 1.4 },
    },
  ],
};

export function addMinimap(view: Plane3D): void {
  const root = document.createElement('div');
  root.id = 'p3d-minimap';
  root.hidden = true;
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = `
    <div class="mm-map"></div>
    <div class="mm-north"><span>N</span></div>
    <svg class="mm-plane" viewBox="-12 -12 24 24">
      <path d="M0-10 1.8-6V-2L10 3v2L1.8 2.6V6.5L4.5 9v1.5L0 9.2-4.5 10.5V9L-1.8 6.5V2.6L-10 5V3L-1.8-2V-6Z"/>
    </svg>
    <small>© OpenStreetMap</small>`;
  document.body.append(root);
  const holder = root.querySelector<HTMLElement>('.mm-map')!;
  const north = root.querySelector<HTMLElement>('.mm-north')!;

  const follower = createFollower();
  let map: maplibregl.Map | null = null;
  let drive: ((now: number) => Pose | null) | null = null;
  let onGround = false;
  let timer = 0;

  const fix = (s: Omit<Fix, 'at'>) => {
    onGround = s.onGround;
    follower.update({ ...s, at: performance.now() });
  };

  const tick = () => {
    const now = performance.now();
    // The follower takes short steps, so catch it up over the time since the last tick.
    let pose: Pose | null = null;
    if (drive) pose = drive(now);
    else for (let t = now - UPDATE_MS; t <= now; t += UPDATE_MS / 2) pose = follower.step(t);
    if (!pose || !map) return;
    map.jumpTo({ center: [pose.lng, pose.lat], bearing: pose.headingDeg, zoom: onGround ? ZOOM_GROUND : ZOOM_AIR });
    north.style.transform = `rotate(${-pose.headingDeg}deg)`;
  };

  const show = () => {
    root.hidden = false;
    // Made on first use, once it has a size on screen.
    map ??= new maplibregl.Map({
      container: holder,
      style: STYLE,
      interactive: false,
      attributionControl: false,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
      fadeDuration: 0,
    });
    window.clearInterval(timer);
    timer = window.setInterval(tick, UPDATE_MS);
    tick();
  };

  const enter = view.enter;
  view.enter = (state, options) => {
    const wasOn = view.isOn();
    enter(state, options);
    if (wasOn || !view.isOn()) return;
    drive = options?.drive ?? null;
    follower.reset();
    fix(state);
    show();
  };

  const publish = view.publish;
  view.publish = state => {
    publish(state);
    if (view.isOn()) fix(state);
  };

  // The view can close itself, so listen for that and not just for exit().
  window.addEventListener('plane-3d-look', event => {
    if ((event as CustomEvent<{ open: boolean }>).detail.open) return;
    window.clearInterval(timer);
    drive = null;
    root.hidden = true;
  });
}
