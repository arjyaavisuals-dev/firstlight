import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import './map-credit.css';

/**
 * The data credits, bottom left, in every look and view. MapLibre collects them from the sources
 * whose layers are showing, so a layer's provider comes and goes with its switch.
 *
 * The line is put on the page, not in the map, so the panels and filters cannot cover it. Its
 * height is published as --credit-h for the panels that sit above it.
 */
export function addMapCredit(map: MapLibreMap): void {
  const line = new maplibregl.AttributionControl({
    compact: false,
    // The sky behind the globe (src/sky.ts).
    customAttribution: 'Sky: <a href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noopener">ESO/S. Brunier</a>',
  }).onAdd(map);
  line.id = 'map-credit';
  document.body.append(line);
  new ResizeObserver(() => {
    document.body.style.setProperty('--credit-h', `${line.offsetHeight}px`);
  }).observe(line);
}
