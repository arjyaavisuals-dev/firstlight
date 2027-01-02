// Where every satellite is, worked out off the main thread. It is told the element sets
// once, then posts one Float32Array a tick: longitude, latitude, height (km) and speed
// (km/s) for each, in the order they were added. NaN where an orbit cannot be worked out.
import { degreesLat, degreesLong, eciToGeodetic, gstime, json2satrec, propagate, twoline2satrec, type SatRec } from 'satellite.js';

export type Elements = { line1: string; line2: string } | { omm: Record<string, string | number> };
export type ToWorker = { type: 'add'; elements: Elements[] } | { type: 'orbit'; index: number } | { type: 'run' } | { type: 'stop' } | { type: 'reset' };
/** One orbit of satellite `index`: [longitude among the stars, latitude, height km] a step. */
export type Orbit = { index: number; points: Float32Array };

const ORBIT_STEPS = 180;

/** A big catalog is worked out less often. */
const tickMs = () => (satrecs.length > 4000 ? 2000 : 1000);
let satrecs: (SatRec | null)[] = [];
let timer = 0;
let running = false;

function tick(): void {
  const now = new Date();
  const gmst = gstime(now);
  const out = new Float32Array(satrecs.length * 4).fill(NaN);
  satrecs.forEach((satrec, i) => {
    const state = satrec && propagate(satrec, now);
    if (!state || !state.position || !state.velocity || typeof state.position === 'boolean' || typeof state.velocity === 'boolean') return;
    const at = eciToGeodetic(state.position, gmst);
    out.set([degreesLong(at.longitude), degreesLat(at.latitude), at.height, Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z)], i * 4);
  });
  postMessage(out, { transfer: [out.buffer] });
}

function schedule(): void {
  self.clearTimeout(timer);
  if (!running) return;
  tick();
  timer = self.setTimeout(schedule, tickMs());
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
  } else if (data.type === 'reset') satrecs = [];
  else running = data.type === 'run';
  schedule();
};
