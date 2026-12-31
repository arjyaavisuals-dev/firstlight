// "3D Buildings" in the Data layers panel: Google's photorealistic 3D tiles anywhere in the world (see
// city-3d-google.ts). While those load, or if they cannot be had: real building footprints
// and heights (OpenStreetMap, through OpenFreeMap) stood up over the satellite picture, with windows
// on the walls, a roof of their own and a low sun.
//
// It steps aside while the plane 3D view is open, which has its own camera and terrain.
import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { FACADE_RATIO, facadeImages } from './city-3d-facades';
import { photorealCity } from './city-3d-google';
import { plane3DIsFlat } from './plane-3d';
import { addStreetView } from './street-view';

const ID = 'city-3d';
const SOURCE = 'city-3d-buildings';
const WALLS = 'city-3d-walls';
const ROOFS = 'city-3d-roofs';
/** Below this zoom the buildings are a few pixels tall: draw nothing. */
const MIN_ZOOM = 14;
/** Lower Manhattan: where the switch takes a viewer who is zoomed out. */
const HOME: [number, number] = [-74.011, 40.707];

const HEIGHT: ExpressionSpecification = ['to-number', ['get', 'render_height'], 8];
const BASE: ExpressionSpecification = ['to-number', ['get', 'render_min_height'], 0];
/** A number that stays with a building, to give neighbours different walls and roofs. */
const PICK: ExpressionSpecification = ['%', ['+', ['round', HEIGHT], ['to-number', ['id'], 0]], 4];
/** Towers are glass; the rest are stone, brick or concrete. */
const WALL: ExpressionSpecification = [
  'step',
  HEIGHT,
  ['match', PICK, 0, 'facade-brick', 1, 'facade-stone', 2, 'facade-concrete', 'facade-stone'],
  90,
  ['match', PICK, 0, 'facade-concrete', 1, 'facade-stone', 'facade-glass'],
];
const ROOF: ExpressionSpecification = ['match', PICK, 0, '#6f6d69', 1, '#98938a', 2, '#56585a', '#aaa9a4'];

export function addCity3D(map: MapLibreMap): void {
  let on = false;
  let planeOpen = false;
  /** The style's own light, put back when the buildings come off. */
  let lightBefore: ReturnType<MapLibreMap['getLight']> | null = null;
  let meta: HTMLElement | null = null;

  const button = document.createElement('button');
  button.id = ID;
  button.type = 'button';

  const photo = photorealCity(map, () => update());
  const street = addStreetView(map);

  function status(text: string): void {
    button.textContent = on ? 'ON' : 'OFF';
    button.className = on ? 'data-toggle-btn active feed-nominal' : 'data-toggle-btn';
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', `3D buildings: ${on ? 'ON' : 'OFF'}`);
    if (meta) meta.textContent = text;
  }

  function removeBuildings(): void {
    for (const id of [ROOFS, WALLS]) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    if (lightBefore !== null) {
      map.setLight(lightBefore);
      lightBefore = null;
    }
  }

  /** Puts on the map what the view calls for. Safe to call at any time. */
  function update(): void {
    // The plane view has its own scene: never touch it from here.
    if (planeOpen || plane3DIsFlat()) return;
    try {
      if (!on || map.getZoom() < MIN_ZOOM) {
        photo.hide();
        street.offer(false);
        removeBuildings();
        if (on) status('Zoom in to a city');
        return;
      }
      photo.show();
      street.offer(photo.state() === 'ready');
      if (photo.state() === 'ready') {
        removeBuildings();
        status('Google photorealistic');
        return;
      }
      const note =
        photo.state() === 'loading'
          ? 'Loading photorealistic tiles…'
          : photo.available
            ? 'Photorealistic unavailable · block buildings'
            : 'No Cesium token · block buildings';
      for (const [id, image] of facadeImages()) if (!map.hasImage(id)) map.addImage(id, image, { pixelRatio: FACADE_RATIO });
      if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: 'vector', url: 'https://tiles.openfreemap.org/planet' });
      if (map.getLayer(ROOFS)) return status(note);
      // With no light of its own, a style has MapLibre's default one.
      lightBefore ??= map.getLight() ?? { anchor: 'viewport', color: '#ffffff', intensity: 0.5, position: [1.15, 210, 30] };
      // A low sun fixed to the ground, so the sides of a building differ and stay so as the map turns.
      map.setLight({ anchor: 'map', color: '#fff3e0', intensity: 0.45, position: [1.3, 135, 40] });
      // Under the camera icons and the labels.
      const before = map.getLayer('cameras-icon') ? 'cameras-icon' : map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
      const shared = { type: 'fill-extrusion', source: SOURCE, 'source-layer': 'building', minzoom: MIN_ZOOM } as const;
      // Outlines that only group their parts are left out, or they would hide the parts.
      const filter: ExpressionSpecification = ['!=', ['get', 'hide_3d'], true];
      if (!map.getLayer(WALLS))
        map.addLayer(
          {
            ...shared,
            id: WALLS,
            filter,
            paint: {
              'fill-extrusion-pattern': WALL,
              'fill-extrusion-height': HEIGHT,
              'fill-extrusion-base': BASE,
              'fill-extrusion-vertical-gradient': true,
            },
          },
          before,
        );
      // A thin slab on top: without it the roofs would be covered in windows.
      map.addLayer(
        {
          ...shared,
          id: ROOFS,
          filter,
          paint: {
            'fill-extrusion-color': ROOF,
            'fill-extrusion-base': HEIGHT,
            'fill-extrusion-height': ['+', HEIGHT, 0.8],
          },
        },
        before,
      );
      status(note);
    } catch (error) {
      // Usually the style is between looks, and 'style.load' calls this again.
      console.warn('[city-3d]', error);
    }
  }

  /** Lets the viewer turn and tilt the map while the buildings are on. */
  function tilt(enable: boolean): void {
    if (enable) {
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
    } else {
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
    }
  }

  button.addEventListener('click', () => {
    if (planeOpen) return;
    street.exit();
    on = !on;
    if (on) photo.retry();
    status(on ? 'Loading…' : 'OpenStreetMap buildings');
    // The buildings stand on the satellite picture.
    window.dispatchEvent(new CustomEvent('city-3d-look', { detail: { open: on } }));
    tilt(on);
    window.dispatchEvent(new Event('stop-spin'));
    if (on) {
      const zoomedOut = map.getZoom() < MIN_ZOOM;
      map.easeTo({
        ...(zoomedOut ? { center: HOME, zoom: 15.5 } : {}),
        pitch: 60,
        duration: zoomedOut ? 2500 : 800,
      });
    } else map.easeTo({ pitch: 20, bearing: 0, duration: 800 });
    update();
  });

  map.on('moveend', update);
  map.on('style.load', update);

  // Sent by the plane view: before it adds its terrain, and after it has removed it.
  window.addEventListener('plane-3d-look', event => {
    const open = (event as CustomEvent<{ open: boolean }>).detail.open;
    if (open) {
      street.exit();
      street.offer(false);
    }
    planeOpen = open;
    button.disabled = open;
    if (open) {
      photo.hide();
      try {
        removeBuildings();
      } catch {
        /* the style is being replaced */
      }
    } else if (on) {
      // Once the plane view has put the camera back.
      map.once('idle', () => {
        if (planeOpen || !on) return;
        tilt(true);
        map.easeTo({ pitch: 60, duration: 600 });
        update();
      });
    }
  });

  // A row in the Data layers panel, after the rows queued before it.
  queueMicrotask(() => {
    const list = document.getElementById('data-toggles');
    if (!list) return;
    const heading = document.createElement('h3');
    heading.className = 'data-layer-group-heading';
    heading.textContent = '3D view';
    const row = document.createElement('div');
    row.className = 'data-toggle-row';
    row.innerHTML = '<div class="data-toggle-top"><div class="data-toggle-left"><span class="data-icon" aria-hidden="true">🏙️</span><span class="data-name">3D Buildings</span></div><div class="data-toggle-right"></div></div><div class="data-toggle-meta"></div>';
    row.querySelector('.data-toggle-right')!.append(button);
    meta = row.querySelector<HTMLElement>('.data-toggle-meta');
    list.append(heading, row);
    status('OpenStreetMap buildings');
  });
}
