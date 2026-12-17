// Small geometry helpers for the defense-site layers (Military bases, Former defense sites).

export type Geometry = { type: string; coordinates: unknown };
export type SiteFeature = { type: 'Feature'; geometry: Geometry | null; properties: Record<string, unknown> | null };
export type SiteCollection = { type: 'FeatureCollection'; features: SiteFeature[] };

/** Every [lng, lat] inside a coordinates value: a point, a ring, a polygon or several. */
function* positions(node: unknown): Generator<[number, number]> {
  if (!Array.isArray(node)) return;
  if (typeof node[0] === 'number' && typeof node[1] === 'number') {
    yield [node[0], node[1]];
    return;
  }
  for (const child of node) yield* positions(child);
}

/**
 * The middle of a shape's bounding box, as [lng, lat]. A shape that crosses the
 * antimeridian is measured the short way round. Null for a shape with no usable position.
 */
export function boxCentre(geometry: Geometry | null): [number, number] | null {
  if (!geometry) return null;
  const all: [number, number][] = [];
  for (const [lng, lat] of positions(geometry.coordinates)) {
    if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90) all.push([lng, lat]);
  }
  if (!all.length) return null;

  const extent = (shift: boolean) => {
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lng, lat] of all) {
      const x = shift && lng < 0 ? lng + 360 : lng;
      if (x < minLng) minLng = x;
      if (x > maxLng) maxLng = x;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    return { minLng, maxLng, minLat, maxLat };
  };

  let box = extent(false);
  if (box.maxLng - box.minLng > 180) box = extent(true);
  let lng = (box.minLng + box.maxLng) / 2;
  if (lng > 180) lng -= 360;
  return [lng, (box.minLat + box.maxLat) / 2];
}

/** One point per feature, at the middle of its shape, with the same properties. */
export function pointsOf(data: SiteCollection): SiteCollection {
  const features: SiteFeature[] = [];
  for (const feature of data.features) {
    const centre = boxCentre(feature.geometry);
    if (!centre) continue;
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: centre }, properties: feature.properties });
  }
  return { type: 'FeatureCollection', features };
}
