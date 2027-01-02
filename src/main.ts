import maplibregl from 'maplibre-gl';
import { addMapCredit } from './map-credit';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { createFilterEngine } from './filters/engine';
import { mountControlBar } from './control-bar';
import { FILTER_ORDER } from './filters/registry';
import { mountVoice } from './voice/voice';
import { mountSettings } from './settings';
import { addLoadingScreen, addVoice } from './loading';
import { addHud } from './hud';
import { addHumidity } from './humidity';
import { addIntelHud } from './intel-hud';
import { addCameras } from './cameras';
import { addAntarctica } from './antarctica';
import { addIcebergs } from './icebergs';
import { addMuni } from './muni';
import { addCape } from './cape';
import { addCyclones } from './cyclones';
import { addHazards } from './hazards';
import { addNature } from './nature';
import { addAurora } from './aurora';
import { addPasses, addRadio } from './explore';
import { addCity3D } from './city-3d';
import { addClouds } from './clouds';
import { addDayNight } from './day-night';
import { constrained } from './device';
import { addSky, viewWithSun } from './sky';
import { addFarTiles } from './far-tiles';
import { addMaritimeLines } from './maritime-lines';
import { addPlanes } from './planes';
import { addMinimap } from './plane-3d-minimap';
import { addPressure } from './pressure';
import { addProjectionToggle, chosenProjection } from './projection';
import { addRadar } from './radar';
import { plane3DIsFlat } from './plane-3d';
import { addPlaneSky } from './plane-3d-sky';
import { addRain } from './rain';
import { addShips } from './ships';
import { addSolar } from './solar';
import { addSatellites } from './satellites/satellites';
import { addBases, addFuds } from './sites';
import { addIss } from './iss';
import { addImagery } from './imagery';
import { addTemperature } from './temperature';
import { addWeather } from './weather/weather';
import { addSpain } from './spain';
import { addSpainFootball } from './spain-football';
import { addWind } from './wind';
import { DEFAULT_LOOK, LABELS, LOOKS, LOOK_ORDER, type LookName, lookForKey, nextLook, parseLook } from './looks';
import { LOOK_ICONS } from './look-icons';

/** Degrees of longitude the Earth turns each second while nobody is touching it. */
const SPIN_DEGREES_PER_SECOND = 2;

let current: LookName = parseLook(window.location.hash) ?? DEFAULT_LOOK;

// Satellite and elevation tiles are many and small: fetch more of them at once than the usual 16.
maplibregl.setMaxParallelImageRequests(32);

// Cached tiles cost memory: the more the device reports, the more are kept. Under 4 GB keeps
// MapLibre's own cache size.
const memoryGB = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;

const map = new maplibregl.Map({
  container: 'map',
  style: LOOKS[current],
  center: [0, 20],
  zoom: 1.4,
  pitch: 20,
  // Below zero, so the globe can be seen small, with the satellite shells around it.
  minZoom: -2,
  maxZoom: 18,
  // The credits are drawn by addMapCredit, outside the map.
  attributionControl: false,
  dragRotate: false,
  pitchWithRotate: false,
  // The 3D chase camera's zoom never stops changing: keep the coarse tiles it has asked for, so
  // there is something to show while the sharp ones arrive.
  cancelPendingTileRequestsWhileZooming: false,
  // Keep more tiles already seen, so looking back in the 3D view doesn't load and sharpen them
  // again. The cache is sized as the tiles in view times the zoom levels, capped at
  // maxTileCacheSize, so both are needed.
  maxTileCacheZoomLevels: memoryGB >= 8 ? 12 : memoryGB >= 4 ? 8 : undefined,
  maxTileCacheSize: memoryGB >= 8 ? 600 : memoryGB >= 4 ? 300 : undefined,
});
map.touchZoomRotate.disableRotation();
addMapCredit(map);
// The black loading screen, up until the viewer presses Enter.
// On Enter the globe faces so that the sun stands above it.
addLoadingScreen(map, () => {
  const { clientWidth, clientHeight } = map.getContainer();
  map.jumpTo({ center: viewWithSun(Date.now(), clientWidth, clientHeight, map.getZoom(), map.getPitch()) });
});
// The stars and Milky Way behind the globe. Before the filters, so each frame's sky is drawn
// before they read it.
const sky = addSky(map, document.getElementById('space')!);
// The visual filters (FLIR, NVG, CRT, Noir, Anime) draw over the map's own canvas, after every map frame.
const filters = createFilterEngine({
  source: map.getCanvas(),
  repaint: () => map.triggerRepaint(),
  background: sky,
});
map.on('render', () => filters.draw());
// Voice lines for the filters. Before the control bar, which switches them.
addVoice(filters);
// The control bar at the bottom (Location, voice, Visual Presets). It switches the filters for now.
// The old filter pill (src/filter-pill.ts, src/pill.css) is no longer mounted but is kept.
const setFilter = mountControlBar(map, filters);
// The microphone: AI voice mode, which can work the map.
mountVoice(map, { looks: LOOK_ORDER, filters: FILTER_ORDER, setFilter });
// The settings button beside Visual Presets, for the viewer's own API keys.
mountSettings();
// The corner readouts. Before the panels, so they draw over it.
addIntelHud(map);
// Before the layers, so the HUD sees their first requests.
addHud();
// Live ships. Before the planes, so planes are drawn above them.
addShips(map);
// Submarine cable routes, listed under Ships.
addMaritimeLines(map);
// Buildings in 3D, switched from the panel.
addCity3D(map);
const planes3d = addPlanes(map);
// Stars and horizon haze for the 3D view. After the planes, so its style handler runs after theirs.
addPlaneSky(map);
// The minimap in the 3D view. Before anything can open the view.
addMinimap(planes3d);
addWind(map);
addRain(map);
addClouds(map);
addTemperature(map);
// Isobars with highs and lows, from the same GFS function.
addPressure(map);
// Simulated radar from the GFS model.
addRadar(map);
addHumidity(map);
addSolar(map);
addCape(map);
// The Weather section: radar, lightning and satellite infrared, their time controls and the panel on the right.
addWeather(map);
// Spain's trains and road incidents, with their own panel on the right while the map is on Spain.
addSpain(map);
// La Liga stadiums with the next match and live score, over Spain.
addSpainFootball(map);
addBases(map);
addFuds(map);
addIss(map);
// Live satellites, drawn over the points below them.
addSatellites(map);
// Recent Sentinel-2 and Landsat pictures of an area the viewer picks.
addImagery(map);
addCyclones(map);
// Active fires and earthquakes.
addHazards(map);
addNature(map);
// The northern and southern lights, from NOAA's forecast.
addAurora(map);
addRadio(map);
addPasses(map);
addCameras(map);
// Antarctic stations, protected areas and historic sites.
addAntarctica(map);
addIcebergs(map);
// Live Muni, San Francisco only, with its own panel on the right.
addMuni(map);
// The distant ground in the 3D view: blurrier far out, to load and draw less.
addFarTiles(map, plane3DIsFlat);

// A new style comes in flat: give it the chosen projection again (the 3D view keeps the map flat while it is open).
map.on('style.load', () => map.setProjection({ type: plane3DIsFlat() ? 'mercator' : chosenProjection() }));
// A tile that does not load is not worth a message.
map.on('error', e => console.warn('[earth]', e.error?.message ?? e));

/* ── Turning ─────────────────────────────────────────────────────────────────────────────────── */

let spinning = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const stopSpinning = () => { spinning = false; };
// A layer that flies the camera somewhere stops the turning first.
window.addEventListener('stop-spin', stopSpinning);
window.addEventListener('start-spin', () => { spinning = true; });
const surface = map.getCanvasContainer();
for (const type of ['pointerdown', 'wheel', 'touchstart']) {
  surface.addEventListener(type, stopSpinning, { passive: true });
}

// Every step of the turning redraws the whole picture: sky, globe and every layer. Where that is
// costly it takes 30 steps a second, not one for every screen refresh.
const spinStepMs = constrained() ? 1000 / 30 : 0;
let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  // The few milliseconds of slack let a step land on the refresh it is due on.
  if (now - last < spinStepMs - 4) return;
  const seconds = Math.min((now - last) / 1000, 0.1);
  last = now;
  // Behind the loading screen there is no one to see it.
  if (!spinning || document.hidden || document.querySelector('#loader:not(.done)')) return;
  const { lng, lat } = map.getCenter();
  map.jumpTo({ center: [lng + SPIN_DEGREES_PER_SECOND * seconds, lat] });
}
requestAnimationFrame(frame);

/* ── Looks ─────────────────────────────────────────────────────────────────────────────────── */

/** What the status line under the buttons calls each view. */
const CODENAMES: Record<LookName, string> = {
  dark: 'Night ops',
  white: 'Daylight',
  satellite: 'Orbital imagery',
};

const toggle = document.createElement('div');
toggle.id = 'looks';
toggle.setAttribute('role', 'group');
toggle.setAttribute('aria-label', 'Map style');
const buttons = LOOK_ORDER.map((name, i) => {
  const button = document.createElement('button');
  button.type = 'button';
  // A round icon button; the name is its label and tooltip (the keys 1, 2 and 3 also switch).
  button.innerHTML = LOOK_ICONS[name];
  button.setAttribute('aria-label', LABELS[name]);
  button.title = `${LABELS[name]} (${i + 1})`;
  button.addEventListener('click', () => void showLook(name));
  toggle.append(button);
  return { name, button };
});
// The status line goes last, so the third child is still the Satellite button.
const readout = document.createElement('p');
readout.className = 'readout';
readout.setAttribute('aria-live', 'polite');
toggle.append(readout);
document.body.append(toggle);
// The 3D / 2D switch, next to the Satellite button.
addProjectionToggle(map, buttons[buttons.length - 1]!.button);
// Day and night, after the 3D / 2D switch.
addDayNight(map, document.getElementById('projection')!);

function markCurrent(): void {
  map.getContainer().dataset.look = current; // map popups style themselves by it
  for (const { name, button } of buttons) button.setAttribute('aria-pressed', String(name === current));
  const label = document.createElement('span');
  label.textContent = 'View';
  const value = document.createElement('b');
  value.textContent = CODENAMES[current];
  readout.replaceChildren(label, value);
}
markCurrent();

let change = 0;

/**
 * Puts the Earth in another look. Only the base layer changes: the camera
 * stays, and nothing reloads. A style that cannot be fetched leaves the
 * current look as it is.
 */
async function showLook(name: LookName): Promise<void> {
  const mine = ++change;
  if (name === current) return;
  const style = LOOKS[name];
  if (typeof style === 'string') {
    try {
      const res = await fetch(style);
      if (!res.ok) return;
    } catch {
      return;
    }
    if (mine !== change) return; // a later switch has taken over
  }
  current = name;
  markCurrent();
  // No diffing: a diffed style fires no 'style.load', which is what makes it a globe again.
  map.setStyle(style, { diff: false });
  window.history.replaceState(null, '', `#${name}`);
}

// The aircraft 3D view wants real imagery under the plane: it asks for the satellite look when it
// opens and for the viewer's own look back when it closes.
let lookBeforePlane: LookName | null = null;
window.addEventListener('plane-3d-look', event => {
  const open = (event as CustomEvent<{ open: boolean }>).detail.open;
  if (open && current !== 'satellite') {
    lookBeforePlane = current;
    void showLook('satellite');
  } else if (!open && lookBeforePlane) {
    const back = lookBeforePlane;
    lookBeforePlane = null;
    void showLook(back);
  }
});

// The 3D Buildings switch shows the satellite imagery under the buildings, and gives the viewer's
// own look back when it is switched off.
let lookBeforeCity: LookName | null = null;
window.addEventListener('city-3d-look', event => {
  const open = (event as CustomEvent<{ open: boolean }>).detail.open;
  if (open && current !== 'satellite') {
    lookBeforeCity = current;
    void showLook('satellite');
  } else if (!open && lookBeforeCity) {
    const back = lookBeforeCity;
    lookBeforeCity = null;
    void showLook(back);
  }
});

window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const name = lookForKey(e.key);
  if (name) void showLook(name);
});

window.addEventListener('hashchange', () => {
  const name = parseLook(window.location.hash);
  if (name) void showLook(name);
});

// A tap with three fingers also goes to the next look.
surface.addEventListener(
  'touchstart',
  e => {
    if (e.touches.length === 3) void showLook(nextLook(current));
  },
  { passive: true },
);
