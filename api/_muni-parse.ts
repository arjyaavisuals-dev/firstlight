// Reads 511.org's VehicleMonitoring answer. Used by api/_muni.ts and, when the visitor has
// saved their own key, by src/muni.ts in the browser.
export type Vehicle = { id: string; route: string; to: string; lat: number; lng: number; bearing?: number };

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
    return [{ ...(Number.isFinite(bearing) && { bearing }), id: String(j.VehicleRef ?? ''), route: String(j.LineRef), to: String([j.DestinationName].flat()[0] ?? ''), lat, lng }];
  });
}
