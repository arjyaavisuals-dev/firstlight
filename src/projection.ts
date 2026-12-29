// The 3D globe / 2D map switch beside the look buttons.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './projection.css';

export type Projection = 'globe' | 'mercator';

let chosen: Projection = 'globe';

/** The projection the viewer picked: what the map goes back to after a close-up view. */
export const chosenProjection = (): Projection => chosen;

/**
 * Puts the switch in `host`, right after `after`: one round button in the same dress as the look
 * buttons (#looks button in style.css), with the map's current projection written on it.
 */
export function addProjectionToggle(map: MapLibreMap, after: Element): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'projection';

  function mark(): void {
    const flat = chosen === 'mercator';
    button.textContent = flat ? '2D' : '3D';
    button.setAttribute('aria-pressed', String(flat));
    const words = flat ? '2D map: switch to 3D globe' : '3D globe: switch to 2D map';
    button.setAttribute('aria-label', words);
    button.title = words;
  }

  button.addEventListener('click', () => {
    chosen = chosen === 'globe' ? 'mercator' : 'globe';
    mark();
    // A flat map that keeps turning would only slide sideways.
    if (chosen === 'mercator') window.dispatchEvent(new Event('stop-spin'));
    // The ship close-up holds the map flat: it applies the choice itself when it closes.
    if (!map.getLayer('selected-vessel-3d')) map.setProjection({ type: chosen });
  });
  mark();
  after.after(button);
}
