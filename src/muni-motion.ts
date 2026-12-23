// Muni positions arrive about once a minute. Between answers each vehicle glides in a straight
// line from where it is drawn to where it was last reported.

type Point = { id: string; lat: number; lng: number };

// Farther than this in one refresh is a bad fix or a reused id, so the vehicle jumps.
const MAX_GLIDE_M = 1500;

function metres(a: Point, b: Point): number {
  const x = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(x, b.lat - a.lat) * 111_320;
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
