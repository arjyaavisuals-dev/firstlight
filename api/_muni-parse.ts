// Reads 511.org's VehicleMonitoring answer. Used by api/_muni.ts and, when the visitor has
// saved their own key, by src/muni.ts in the browser.
export type Vehicle = { id: string; route: string; to: string; lat: number; lng: number; bearing?: number;
  // When the position was recorded (ms), the next stop and 511's word for how full it is.
  seen?: number; next?: string; occupancy?: string;
  // Metres per second, worked out in the browser from two positions.
  speed?: number };

export const muniUrl = (key: string) =>
  `https://api.511.org/transit/VehicleMonitoring?api_key=${encodeURIComponent(key)}&agency=SF&format=json`;

export function parseMuni(text: string): Vehicle[] {
  // 511 puts a byte order mark before its JSON.
  const json = JSON.parse(text.replace(/^\uFEFF/, ''));
  const delivery = [json?.Siri?.ServiceDelivery?.VehicleMonitoringDelivery].flat()[0];
  const rows: any[] = delivery?.VehicleActivity ?? [];
  return rows.flatMap(row => {
    const j = row?.MonitoredVehicleJourney;
    const lat = Number(j?.VehicleLocation?.Latitude);
    const lng = Number(j?.VehicleLocation?.Longitude);
    if (!j?.LineRef || !lat || !lng) return [];
    const bearing = parseFloat(j.Bearing);
    const seen = Date.parse(row.RecordedAtTime);
    const next = [j.MonitoredCall?.StopPointName].flat()[0];
    const extra = {
      ...(Number.isFinite(bearing) && { bearing }),
      ...(Number.isFinite(seen) && { seen }),
      ...(next && { next: String(next) }),
      ...(j.Occupancy && { occupancy: String(j.Occupancy) }),
    };
    return [{ ...extra, id: String(j.VehicleRef ?? ''), route: String(j.LineRef), to: String([j.DestinationName].flat()[0] ?? ''), lat, lng }];
  });
}
