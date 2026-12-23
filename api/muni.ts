// Live Muni vehicle positions from 511.org. Needs the FIVE11_API_KEY environment variable.
// 511 allows 60 requests an hour per key, so one answer is kept for 65 seconds and shared.
const TTL_MS = 65_000;

type Vehicle = { id: string; route: string; to: string; lat: number; lng: number };

let cached: { body: Vehicle[]; at: number } | null = null;
let triedAt = 0;
let pending: Promise<Vehicle[]> | null = null;

async function build(key: string): Promise<Vehicle[]> {
  const url = `https://api.511.org/transit/VehicleMonitoring?api_key=${encodeURIComponent(key)}&agency=SF&format=json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`511.org ${res.status}`);
  // 511 puts a byte order mark before its JSON.
  const json = JSON.parse((await res.text()).replace(/^\uFEFF/, ''));
  const delivery = [json?.Siri?.ServiceDelivery?.VehicleMonitoringDelivery].flat()[0];
  const rows: any[] = delivery?.VehicleActivity ?? [];
  return rows.flatMap(row => {
    const j = row?.MonitoredVehicleJourney;
    const lat = Number(j?.VehicleLocation?.Latitude);
    const lng = Number(j?.VehicleLocation?.Longitude);
    if (!j?.LineRef || !lat || !lng) return [];
    return [{ id: String(j.VehicleRef ?? ''), route: String(j.LineRef), to: String([j.DestinationName].flat()[0] ?? ''), lat, lng }];
  });
}

export async function GET() {
  const key = process.env.FIVE11_API_KEY;
  if (!key) return Response.json({ error: 'FIVE11_API_KEY is not set' }, { status: 503 });
  if (pending || Date.now() - triedAt > TTL_MS) {
    try {
      if (!pending) {
        triedAt = Date.now();
        pending = build(key).finally(() => {
          pending = null;
        });
      }
      cached = { body: await pending, at: Date.now() };
    } catch (e) {
      console.warn('[muni]', e);
    }
  }
  if (!cached) return Response.json({ error: 'Muni positions unavailable' }, { status: 502 });
  return Response.json(cached, { headers: { 'Cache-Control': 'public, s-maxage=65' } });
}
