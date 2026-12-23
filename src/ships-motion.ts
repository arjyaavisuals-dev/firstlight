// How a ship moves between AIS reports, so that it glides and never jumps.
export type Report = { lng: number; lat: number; sog: number; cog: number; ageS: number };
export type Track = Report & {
  /** When the reported position was true (ms). */
  at: number;
  /** Drawn position minus predicted position when the report arrived. Fades to zero. */
  offLng: number;
  offLat: number;
  easeFrom: number;
};

export const EASE_MS = 8_000;
/** A ship is not carried further than this past its last report. */
const MAX_PREDICT_S = 180;
/** A correction bigger than this (degrees) is a bad fix: do not slide across the map. */
const MAX_EASE_DEG = 1;

const wrap = (d: number) => d - 360 * Math.round(d / 360);

export function position(t: Track, now: number): [number, number] {
  const seconds = Math.min(MAX_PREDICT_S, Math.max(0, (now - t.at) / 1000));
  const degrees = t.sog >= 0.5 ? (t.sog * 0.514444 * seconds) / 111_195 : 0;
  const course = (t.cog * Math.PI) / 180;
  const p = Math.min(1, Math.max(0, (now - t.easeFrom) / EASE_MS));
  const left = 1 - p * p * (3 - 2 * p);
  const lng = t.lng + (degrees * Math.sin(course)) / Math.max(0.05, Math.cos((t.lat * Math.PI) / 180));
  return [lng + t.offLng * left, t.lat + degrees * Math.cos(course) + t.offLat * left];
}

export function update(old: Track | undefined, r: Report, now: number): Track {
  // The same report again: keep its clock, or the ship would slide backwards.
  if (old && old.lng === r.lng && old.lat === r.lat) return old;
  const next: Track = { ...r, at: now - r.ageS * 1000, offLng: 0, offLat: 0, easeFrom: now };
  if (!old) return next;
  const [wasLng, wasLat] = position(old, now);
  const [lng, lat] = position({ ...next, easeFrom: -EASE_MS }, now);
  const dLng = wrap(wasLng - lng);
  const dLat = wasLat - lat;
  if (Math.hypot(dLng, dLat) < MAX_EASE_DEG) {
    next.offLng = dLng;
    next.offLat = dLat;
  }
  return next;
}
