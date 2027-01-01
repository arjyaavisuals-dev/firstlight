import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import './map-credit.css';
// The look of the left data layers panel, over hud.css.
import './hud-skin.css';

/**
 * The data credits, bottom right, in every look and view. MapLibre collects them from the sources
 * whose layers are showing, so a layer's provider comes and goes with its switch.
 *
 * The line is put on the page, not in the map, so the panels and filters cannot cover it. Its
 * height is published as --credit-h for the panels that sit above it.
 */
export function addMapCredit(map: MapLibreMap): void {
  const line = new maplibregl.AttributionControl({ compact: false }).onAdd(map);
  line.id = 'map-credit';
  document.body.append(line);
  new ResizeObserver(() => {
    document.body.style.setProperty('--credit-h', `${line.offsetHeight}px`);
  }).observe(line);
}
