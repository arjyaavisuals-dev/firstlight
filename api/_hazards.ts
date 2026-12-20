// Pure helpers for the Cyclones layer, ported from Aegis Martin (MIT License):
// src/lib/hazards.ts. api/cyclones.ts fetches from GDACS; this file checks and reshapes.
// The leading underscore keeps Vercel from publishing this file as a function.

export type Feature = {
  type: 'Feature';
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, string | number>;
};

type Raw = { geometry?: { type?: unknown; coordinates?: unknown } | null; properties?: Record<string, unknown> | null };

const list = (body: unknown): Raw[] => {
  const features = (body as { features?: unknown } | null)?.features;
  return Array.isArray(features) ? (features as Raw[]) : [];
};
const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '');

export interface Storm {
  id: string;
  name: string;
  alert: string;
  severity: string;
  geometryUrl: string;
}

/** Storms GDACS still marks as current, from its event search. */
export function currentStorms(body: unknown): Storm[] {
  const out: Storm[] = [];
  for (const { properties: p } of list(body)) {
    if (!p || str(p.eventtype) !== 'TC' || str(p.iscurrent).toLowerCase() !== 'true') continue;
    const id = str(p.eventid, 12);
    const episode = str(p.episodeid, 12);
    if (!/^\d+$/.test(id) || !/^\d+$/.test(episode) || out.some(s => s.id === id)) continue;
    out.push({
      id,
      name: str(p.name) || str(p.eventname) || 'Tropical cyclone',
      alert: str(p.alertlevel, 12),
      severity: str((p.severitydata as { severitytext?: unknown } | undefined)?.severitytext),
      // Built here from checked ids, so a response can't point the server elsewhere.
      geometryUrl: `https://www.gdacs.org/gdacsapi/api/polygons/getgeometry?eventtype=TC&eventid=${id}&episodeid=${episode}`,
    });
  }
  return out;
}

/** A storm's track line, forecast cone and positions from GDACS geometry. */
export function stormFeatures(storm: Storm, body: unknown): Feature[] {
  const out: Feature[] = [];
  for (const { geometry: g, properties: p } of list(body)) {
    const cls = str(p?.Class);
    const kind = cls.startsWith('Poly_Cones') ? 'cone' : cls.startsWith('Line_Line') ? 'track' : /^Point_\d+$/.test(cls) ? 'position' : null;
    if (!kind || !g || typeof g.type !== 'string' || !g.coordinates) continue;
    out.push({
      type: 'Feature',
      geometry: { type: g.type, coordinates: g.coordinates },
      properties: {
        kind,
        name: storm.name,
        alert: storm.alert,
        severity: storm.severity,
        time: kind === 'position' ? str(p?.trackdate) : '',
      },
    });
  }
  return out;
}
