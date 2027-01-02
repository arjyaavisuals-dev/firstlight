// The satellites on the 3D globe, each at its true height, with orbit rings for the space station
// and the one picked. The flat 2D map and the close-up views keep the ground dots.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { siderealAngle } from '../sky-math';
import { EARTH_KM, projector, unit, type View } from './orbit-math';
import { drawTags, type Tagged } from './tags';
import { overlayRatio } from '../device';

export type Words = { name: string; label: string; station: boolean };
export type Dot = { id: number; color: string; lng: number; lat: number; km: number; words?: Words };
export type Ring = {
  color: string;
  /** [longitude among the stars, latitude, height km] round one orbit. */
  points: Float32Array;
};

const ISS = 25544;

export function addOrbitView(map: MapLibreMap) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  const ctx = canvas.getContext('2d');

  /** Dots of one colour, drawn together. */
  let batches = new Map<string, { ids: number[]; at: Float32Array }>();
  let rings: Ring[] = [];
  let names = new Map<number, Words>();
  /** Who had a tag in the last frame: they keep it, so tags don't jump between neighbours. */
  let tagged = new Set<number>();
  let picked = 0;
  let on = false;
  /** Where the dots were last drawn, for clicks. */
  let seen: { id: number; x: number; y: number }[] = [];

  const flat = () => map.getProjection?.()?.type === 'mercator';

  function draw(): void {
    if (!ctx) return;
    if (!canvas.isConnected) map.getCanvasContainer().append(canvas);
    const { clientWidth: width, clientHeight: height } = map.getCanvas();
    const ratio = overlayRatio();
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    seen = [];
    if (!on || flat()) return;

    const transform = (map as unknown as { transform: { fov?: number; centerPoint?: { x: number; y: number } } }).transform;
    const { lng, lat } = map.getCenter();
    const view: View = {
      lng, lat, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), height,
      fov: transform.fov ?? 36.87,
      cx: transform.centerPoint?.x ?? width / 2,
      cy: transform.centerPoint?.y ?? height / 2,
    };
    const project = projector(view);

    // Rings first, under the dots. They hang still among the stars while the Earth turns inside.
    const turn = (siderealAngle(Date.now()) * 180) / Math.PI;
    ctx.lineWidth = 1.2;
    for (const ring of rings) {
      ctx.strokeStyle = ring.color;
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      let drawing = false;
      for (let i = 0; i < ring.points.length; i += 3) {
        const p = project(...unit(ring.points[i]! - turn, ring.points[i + 1]!, 1 + ring.points[i + 2]! / EARTH_KM));
        if (!p) drawing = false;
        else if (drawing) ctx.lineTo(p[0], p[1]);
        else {
          ctx.moveTo(p[0], p[1]);
          drawing = true;
        }
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    const spot: [number, number] = [0, 0];
    const size = Math.max(1.6, Math.min(5, 1.2 + view.zoom * 0.6));
    for (const [color, { ids, at }] of batches) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < ids.length; i++) {
        const p = project(at[i * 3]!, at[i * 3 + 1]!, at[i * 3 + 2]!, spot);
        if (!p || p[0] < -8 || p[1] < -8 || p[0] > width + 8 || p[1] > height + 8) continue;
        const s = { id: ids[i]!, x: p[0], y: p[1] };
        seen.push(s);
        ctx.rect(s.x - size / 2, s.y - size / 2, size, size);
      }
      ctx.fill();
    }

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    for (const s of seen) {
      if (s.id !== picked) continue;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 7, 0, 2 * Math.PI);
      ctx.stroke();
    }

    const candidates: Tagged[] = [];
    for (const s of seen) {
      const words = names.get(s.id);
      // Starlink is points only: thousands of near-identical names.
      if (!words) continue;
      const priority = s.id === picked ? 4 : s.id === ISS ? 3 : words.station ? 2 : tagged.has(s.id) ? 1 : 0;
      candidates.push({ id: s.id, x: s.x, y: s.y, name: words.name, label: words.label, priority });
    }
    tagged = drawTags(ctx, candidates);
  }

  map.on('render', () => {
    if (on || seen.length) draw();
  });

  return {
    /** The satellites to show now. */
    set(dots: Dot[], orbits: Ring[], pickedId: number): void {
      const groups = new Map<string, Dot[]>();
      for (const d of dots) {
        const group = groups.get(d.color);
        if (group) group.push(d);
        else groups.set(d.color, [d]);
      }
      batches = new Map(
        [...groups].map(([color, group]) => {
          const at = new Float32Array(group.length * 3);
          group.forEach((d, i) => at.set(unit(d.lng, d.lat, 1 + d.km / EARTH_KM), i * 3));
          return [color, { ids: group.map(d => d.id), at }];
        }),
      );
      rings = orbits;
      names = new Map(dots.flatMap(d => (d.words ? [[d.id, d.words] as const] : [])));
      picked = pickedId;
      on = true;
      draw();
    },
    clear(): void {
      on = false;
      draw();
    },
    /** The satellite nearest a click, within `reach` px. */
    pick(x: number, y: number, reach: number): number | null {
      let best: number | null = null;
      let nearest = reach;
      for (const s of seen) {
        const d = Math.hypot(s.x - x, s.y - y);
        if (d <= nearest) {
          nearest = d;
          best = s.id;
        }
      }
      return best;
    },
    flat,
  };
}
