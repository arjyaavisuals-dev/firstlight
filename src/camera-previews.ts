// Small live panels above the cameras in view once the map is zoomed to street level. Follows Aegis
// Martin's CctvPreviews (MIT License, Copyright (c) 2026 simplifaisoul): nearest the middle first,
// never overlapping, and only a few videos at once.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './camera-previews.css';

const MIN_ZOOM = 13;
const MAX_TILES = 6;
const MAX_VIDEOS = 3;
/** Tile size and the gap to its marker (CSS px); camera-previews.css draws to the same numbers. */
const W = 156, H = 112, GAP = 22;

type Cam = { id: number; name: string; lat: number; lng: number; image?: string; video?: string };

export function createCameraPreviews<C extends Cam>(
  map: MapLibreMap,
  opts: {
    cameras: () => C[];
    /** The camera already open in the big panel, which needs no small one. */
    selected: () => number;
    open: (cam: C) => void;
    /** Starts a camera's picture inside the element; returns what stops it. */
    feed: (cam: C, into: HTMLElement) => () => void;
  },
) {
  // Among the canvases, so dragging and scrolling over a tile still move the map.
  const root = map.getCanvasContainer().appendChild(document.createElement('div'));
  root.className = 'cam-peeks';
  const tiles = new Map<number, { cam: C; el: HTMLElement; stop: () => void }>();
  let suspended = false;

  /** Above its marker, or below when there is no room above. */
  function place(cam: C): { x: number; y: number; below: boolean } {
    const p = map.project([cam.lng, cam.lat]);
    const below = p.y - GAP - H < 8;
    return { x: p.x - W / 2, y: below ? p.y + GAP : p.y - GAP - H, below };
  }

  function position(): void {
    for (const { cam, el } of tiles.values()) {
      const { x, y, below } = place(cam);
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      el.toggleAttribute('data-below', below);
    }
  }

  function make(cam: C): { cam: C; el: HTMLElement; stop: () => void } {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'cam-peek';
    el.title = cam.name;
    el.setAttribute('aria-label', `Open camera: ${cam.name}`);
    const view = el.appendChild(document.createElement('span'));
    view.className = 'cam-peek-view';
    const name = el.appendChild(document.createElement('span'));
    name.className = 'cam-peek-name';
    name.textContent = cam.name;
    // A click opens the camera; the end of a map drag that started on the tile does not.
    let down = [0, 0];
    el.addEventListener('pointerdown', e => (down = [e.clientX, e.clientY]));
    el.addEventListener('click', e => {
      e.stopPropagation(); // the map must not also pick whatever lies under the tile
      if (e.detail === 0 || Math.hypot(e.clientX - down[0]!, e.clientY - down[1]!) < 6) opts.open(cam);
    });
    el.addEventListener('dblclick', e => e.stopPropagation());
    root.append(el);
    return { cam, el, stop: opts.feed(cam, view) };
  }

  /** Chooses which cameras have a tile. Tiles that stay keep their running picture. */
  function sync(): void {
    const chosen: { cam: C; x: number; y: number }[] = [];
    if (!suspended && map.getZoom() >= MIN_ZOOM) {
      const { clientWidth: width, clientHeight: height } = map.getCanvas();
      const bounds = map.getBounds();
      const near = opts
        .cameras()
        .filter(c => (c.video || c.image) && c.id !== opts.selected() && bounds.contains([c.lng, c.lat]))
        .map(cam => {
          const p = map.project([cam.lng, cam.lat]);
          return { cam, d: Math.hypot(p.x - width / 2, p.y - height / 2) };
        })
        // A tile already up counts as a little nearer, so a small pan does not swap the set.
        .sort((a, b) => a.d * (tiles.has(a.cam.id) ? 0.7 : 1) - b.d * (tiles.has(b.cam.id) ? 0.7 : 1));
      let videos = 0;
      for (const { cam } of near) {
        if (chosen.length >= MAX_TILES) break;
        if (cam.video && videos >= MAX_VIDEOS) continue;
        const { x, y } = place(cam);
        if (x < 8 || x + W > width - 8 || y < 8 || y + H > height - 8) continue;
        if (chosen.some(o => Math.abs(o.x - x) < W + 8 && Math.abs(o.y - y) < H + 8)) continue;
        chosen.push({ cam, x, y });
        if (cam.video) videos++;
      }
    }
    const keep = new Set(chosen.map(c => c.cam.id));
    for (const [id, tile] of tiles) {
      if (keep.has(id)) continue;
      tile.stop();
      tile.el.remove();
      tiles.delete(id);
    }
    for (const { cam } of chosen) if (!tiles.has(cam.id)) tiles.set(cam.id, make(cam));
    position();
  }

  map.on('move', position);
  map.on('moveend', sync);
  map.on('resize', sync);
  // The aircraft 3D view takes the camera: no tiles floating over it.
  window.addEventListener('plane-3d-look', e => {
    suspended = (e as CustomEvent<{ open: boolean }>).detail.open;
    sync();
  });

  return { sync };
}
