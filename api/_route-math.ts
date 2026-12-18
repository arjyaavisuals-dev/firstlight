// The arithmetic behind the flight route lookup, ported from Aegis Martin
// (src/app/api/flight-route/route.ts), MIT License. Kept apart from the function so it
// can be tested; the leading underscore keeps Vercel from publishing it.

type Point = { lat: number; lng: number };
type Ends = { origin: Point; destination: Point };

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** How far along the route the plane is, and when it left and will land, at its ground speed. */
export function estimateTimes(
  o: Point,
  d: Point,
  at: Point,
  speedKt: number | null,
  now = Date.now(),
) {
  const total = haversineKm(o.lat, o.lng, d.lat, d.lng);
  const done = haversineKm(o.lat, o.lng, at.lat, at.lng);
  const left = haversineKm(at.lat, at.lng, d.lat, d.lng);
  const kmh = speedKt && speedKt > 50 ? speedKt * 1.852 : 800;
  return {
    progress: total > 0 ? Math.min(1, Math.max(0, done / total)) : 0,
    departureTime: new Date(now - (done / kmh) * 3_600_000).toISOString(),
    arrivalTime: new Date(now + (left / kmh) * 3_600_000).toISOString(),
  };
}

/** Whether a route could be the one this plane is flying. */
export function plausible(route: Ends, lat: number, lng: number): boolean {
  const { origin, destination } = route;
  const length = haversineKm(origin.lat, origin.lng, destination.lat, destination.lng);
  if (length < 30) return false; // a hop this short is bad data
  const reach = length * 1.5;
  return (
    haversineKm(lat, lng, origin.lat, origin.lng) <= reach || haversineKm(lat, lng, destination.lat, destination.lng) <= reach
  );
}
