// Muni positions arrive about once a minute. Between answers each vehicle glides in a straight
// line from where it is drawn to where it was last reported.

type Point = { id: string; lat: number; lng: number; bearing?: number; seen?: number; speed?: number };

// Farther than this in one refresh is a bad fix or a reused id, so the vehicle jumps.
const MAX_GLIDE_M = 1500;

function metres(a: Point, b: Point): number {
  const x = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(x, b.lat - a.lat) * 111_320;
}

// Which way each vehicle faces, in degrees from north: as reported, else the way it has moved
// since `before`, else as it faced then.
export function heading<T extends Point>(before: Point[], next: T[]): T[] {
  const last = new Map(before.filter(v => v.id).map(v => [v.id, v]));
  return next.map(v => {
    const a = last.get(v.id);
    if (v.bearing !== undefined || !a) return v;
    const moved = metres(a, v);
    if (moved < 10 || moved > MAX_GLIDE_M) return { ...v, bearing: a.bearing };
    const east = (v.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
    return { ...v, bearing: (Math.atan2(east, v.lat - a.lat) * 180) / Math.PI };
  });
}

// Average speed between the last two recorded positions, in a straight line, so a vehicle that
// turned a corner reads low. No figure for an implausible jump.
export function speeds<T extends Point>(before: Point[], next: T[]): T[] {
  const last = new Map(before.filter(v => v.id).map(v => [v.id, v]));
  return next.map(v => {
    const a = last.get(v.id);
    if (a?.seen === undefined || v.seen === undefined) return v;
    const seconds = (v.seen - a.seen) / 1000;
    // The same recording again: keep the figure already worked out.
    if (seconds === 0) return { ...v, speed: a.speed };
    const speed = metres(a, v) / seconds;
    return seconds > 0 && seconds < 300 && speed < 35 ? { ...v, speed } : v;
  });
}

// `progress` runs from 0 (where `from` had each vehicle) to 1 (where `to` has it).
export function glide<T extends Point>(from: Point[], to: T[], progress: number): T[] {
  const t = Math.min(Math.max(progress, 0), 1);
  const before = new Map(from.filter(v => v.id).map(v => [v.id, v]));
  return to.map(v => {
    const a = before.get(v.id);
    if (!a || metres(a, v) > MAX_GLIDE_M) return v;
    return { ...v, lat: a.lat + (v.lat - a.lat) * t, lng: a.lng + (v.lng - a.lng) * t };
  });
}
