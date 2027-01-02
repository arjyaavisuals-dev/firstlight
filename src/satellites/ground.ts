// The picked satellite's ground: outlines on the map of where it can be seen from (the horizon)
// and what a lens under it takes in, and a small imagery view looking straight down.
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import { cone, coverage, widthKm, type Point, type Satellite } from './footprint';

const ID = 'sat-ground';
const TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const CREDIT = 'Archive imagery, not live · Powered by Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community';
const EARTH_KM = 6371.0088;
const RAD = Math.PI / 180;

/** 60° in low orbit; higher up, narrowed to fit the Earth's disk with a little room. */
const lensDeg = (km: number) => Math.min(60, (2 * Math.asin(EARTH_KM / (EARTH_KM + km)) * 1.15) / RAD);

/** The map zoom that fits `km` of ground across `px` pixels. */
const zoomFor = (km: number, lat: number, px: number) =>
  Math.min(18, Math.max(0, Math.log2((40_075_016.686 * Math.cos(lat * RAD) * Math.max(px, 1)) / (512 * km * 1000))));

/** A closed outline, its longitudes kept running on across the date line. */
function outline(ring: Point[], kind: string) {
  let last = ring[0]!.lng;
  const coordinates = [...ring, ring[0]!].map(p => {
    last = p.lng - 360 * Math.round((p.lng - last) / 360);
    return [last, p.lat];
  });
  return { type: 'Feature' as const, properties: { kind }, geometry: { type: 'LineString' as const, coordinates } };
}

/** The direction of travel over the ground, degrees from north. */
const bearing = (a: Point, b: Point) =>
  Math.atan2(
    Math.sin((b.lng - a.lng) * RAD) * Math.cos(b.lat * RAD),
    Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lng - a.lng) * RAD),
  ) / RAD;

export function createGround(map: MapLibreMap) {
  const box = document.createElement('div');
  box.hidden = true;
  box.style.flex = 'none';
  const label = document.createElement('p');
  const holder = document.createElement('div');
  holder.style.cssText = 'height:150px;border-radius:8px;overflow:hidden;background:#000;';
  // A wrapper, so the mark can sit over the map: the point straight below.
  const frame = document.createElement('div');
  frame.style.position = 'relative';
  const mark = document.createElement('span');
  mark.textContent = '+';
  mark.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-size:22px;color:#4fd8f5;pointer-events:none;';
  frame.append(holder, mark);
  const credit = document.createElement('p');
  credit.className = 'sat-credit';
  credit.textContent = CREDIT;
  box.append(label, frame, credit);

  let view: maplibregl.Map | null = null;
  /** Where the direction of travel was last measured from. */
  let anchor: (Point & { id: number }) | null = null;
  let heading = 0;

  function lines(features: ReturnType<typeof outline>[]): void {
    const data = { type: 'FeatureCollection' as const, features };
    try {
      const source = map.getSource(ID) as GeoJSONSource | undefined;
      if (source) source.setData(data);
      else if (features.length) {
        map.addSource(ID, { type: 'geojson', data });
        map.addLayer({
          id: ID, type: 'line', source: ID,
          paint: {
            'line-color': ['match', ['get', 'kind'], 'lens', '#ffffff', '#4fd8f5'],
            'line-width': 1.5,
          },
        });
      }
    } catch {
      /* the style is not ready; the next update tries again */
    }
  }

  function set(sat: (Satellite & { id: number }) | null): void {
    box.hidden = !sat;
    if (!sat) {
      anchor = null;
      lines([]);
      return;
    }
    if (anchor?.id !== sat.id) {
      anchor = { id: sat.id, lat: sat.lat, lng: sat.lng };
      heading = 0;
    } else if (Math.abs(sat.lat - anchor.lat) + Math.abs(sat.lng - anchor.lng) > 0.005) {
      heading = bearing(anchor, sat);
      anchor = { id: sat.id, lat: sat.lat, lng: sat.lng };
    }
    const fov = lensDeg(sat.km);
    const across = widthKm(sat, fov, heading);
    lines([outline(coverage(sat), 'horizon'), outline(cone(sat, fov / 2), 'lens')]);
    label.textContent = `VIEW BELOW · ${Math.round(across).toLocaleString('en-US')} KM ACROSS`;
    // Made on first use, once the box has a size on screen.
    view ??= new maplibregl.Map({
      container: holder,
      style: {
        version: 8,
        projection: { type: 'globe' },
        sources: { esri: { type: 'raster', tiles: [TILES], tileSize: 256, maxzoom: 18 } },
        layers: [{ id: 'esri', type: 'raster', source: 'esri' }],
      },
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
    });
    view.jumpTo({ center: [sat.lng, sat.lat], zoom: zoomFor(across, sat.lat, holder.clientWidth), bearing: heading });
  }

  return { box, set };
}
