// Where every satellite is, worked out off the main thread. It is told the element sets
// once, then posts one Float32Array a frame: longitude, latitude, height (km) and speed
// (km/s) for each, in the order they were added. NaN where an orbit cannot be worked out.
//
// Orbits are solved once a tick. The frames in between are blended from the positions at
// the two ends of the tick, so satellites move evenly instead of jumping once a tick.
import { degreesLat, degreesLong, eciToGeodetic, gstime, json2satrec, propagate, twoline2satrec, type SatRec } from 'satellite.js';

export type Elements = { line1: string; line2: string } | { omm: Record<string, string | number> };
export type ToWorker = { type: 'add'; elements: Elements[] } | { type: 'orbit'; index: number } | { type: 'run' } | { type: 'stop' } | { type: 'reset' };
/** One orbit of satellite `index`: [longitude among the stars, latitude, height km] a step. */
export type Orbit = { index: number; points: Float32Array };

const ORBIT_STEPS = 180;

/** A big catalog is worked out less often. */
const tickMs = () => (satrecs.length > 4000 ? 2000 : 1000);
/** Time between frames. Longer for a big catalog: every frame is redrawn in full. */
const frameMs = () => Math.max(100, satrecs.length / 40);
let satrecs: (SatRec | null)[] = [];
let timer = 0;
let running = false;

/** Every satellite at one moment. */
type Solved = { time: number; values: Float32Array };
/** The two ends of the current tick. */
let ends: [Solved, Solved] | null = null;

function solve(time: number): Solved {
  const date = new Date(time);
  const gmst = gstime(date);
  const values = new Float32Array(satrecs.length * 4).fill(NaN);
  satrecs.forEach((satrec, i) => {
    const state = satrec && propagate(satrec, date);
    if (!state || !state.position || !state.velocity || typeof state.position === 'boolean' || typeof state.velocity === 'boolean') return;
    const at = eciToGeodetic(state.position, gmst);
    values.set([degreesLong(at.longitude), degreesLat(at.latitude), at.height, Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z)], i * 4);
  });
  return { time, values };
}

function frame(): void {
  const now = Date.now();
  if (!ends || now < ends[0].time || now >= ends[1].time) {
    // Carry on from the last tick's end, unless it is too old (a pause, a sleeping tab).
    const last = ends?.[1];
    const start = last && now >= last.time && now - last.time < tickMs() ? last : solve(now);
    ends = [start, solve(start.time + tickMs())];
  }
  const [from, to] = ends;
  const k = (now - from.time) / (to.time - from.time);
  const out = new Float32Array(to.values.length);
  for (let i = 0; i < out.length; i++) {
    const a = from.values[i]!;
    let step = to.values[i]! - a;
    // Longitude (every fourth value) goes the short way across the date line.
    const longitude = i % 4 === 0;
    if (longitude) step -= 360 * Math.round(step / 360);
    let value = a + step * k;
    if (longitude) value -= 360 * Math.round(value / 360);
    out[i] = value;
  }
  postMessage(out, { transfer: [out.buffer] });
}

function schedule(): void {
  self.clearTimeout(timer);
  if (!running) return;
  frame();
  timer = self.setTimeout(schedule, frameMs());
}

function orbit(index: number): void {
  const satrec = satrecs[index];
  if (!satrec) return;
  // `no` is the mean motion in radians a minute.
  const periodMs = ((2 * Math.PI) / satrec.no) * 60_000;
  const points = new Float32Array((ORBIT_STEPS + 1) * 3).fill(NaN);
  const start = Date.now() - periodMs / 2;
  for (let i = 0; i <= ORBIT_STEPS; i++) {
    const state = propagate(satrec, new Date(start + (periodMs * i) / ORBIT_STEPS));
    if (!state || !state.position || typeof state.position === 'boolean') continue;
    // With no sidereal turn the longitude is the one among the stars: the orbit closes.
    const at = eciToGeodetic(state.position, 0);
    points.set([degreesLong(at.longitude), degreesLat(at.latitude), at.height], i * 3);
  }
  postMessage({ index, points } satisfies Orbit, { transfer: [points.buffer] });
}

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'orbit') return orbit(data.index);
  if (data.type === 'add') {
    for (const e of data.elements) {
      try {
        satrecs.push('omm' in e ? json2satrec(e.omm as unknown as Parameters<typeof json2satrec>[0]) : twoline2satrec(e.line1, e.line2));
      } catch {
        satrecs.push(null);
      }
    }
    ends = null;
  } else if (data.type === 'reset') {
    satrecs = [];
    ends = null;
  } else running = data.type === 'run';
  schedule();
};
