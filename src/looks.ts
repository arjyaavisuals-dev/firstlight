import type { StyleSpecification } from 'maplibre-gl';

export type LookName = 'dark' | 'white' | 'satellite';

/**
 * The three looks of the Earth. To change a tile source, change one line here.
 *
 * Each source is keyless. Read the provider's terms before you use it in
 * anything public, and keep the attribution (the styles carry it).
 */
const SATELLITE: StyleSpecification = {
  version: 8,
  sources: {
    imagery: {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 18,
      attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
    },
  },
  layers: [
    { id: 'base', type: 'background', paint: { 'background-color': '#0e0e0e' } },
    // A short fade (the default is 300 ms), so a loaded tile shows sooner.
    { id: 'imagery', type: 'raster', source: 'imagery', paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 100 } },
  ],
};

export const LOOKS: Record<LookName, string | StyleSpecification> = {
  // CARTO Dark Matter with labels, as Aegis Martin uses.
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  // CARTO Positron: the light partner of Dark Matter.
  white: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  satellite: SATELLITE,
};

export const DEFAULT_LOOK: LookName = 'dark';

/** Looks in the order the toggle shows them and a three-finger tap cycles them. */
export const LOOK_ORDER: readonly LookName[] = ['dark', 'white', 'satellite'];

export const LABELS: Record<LookName, string> = {
  dark: 'Dark',
  white: 'Light',
  satellite: 'Satellite',
};

const HASHES: Record<string, LookName> = {
  dark: 'dark',
  white: 'white',
  light: 'white',
  satellite: 'satellite',
  sat: 'satellite',
};

const KEYS: Record<string, LookName> = {
  '1': 'dark',
  '2': 'white',
  '3': 'satellite',
};

/** The look a URL hash names ("#white"), or null. */
export function parseLook(hash: string): LookName | null {
  const word = hash.replace(/^#/, '').trim().toLowerCase();
  return Object.hasOwn(HASHES, word) ? (HASHES[word] as LookName) : null;
}

/** The look a key switches to (1, 2 or 3), or null. */
export function lookForKey(key: string): LookName | null {
  return Object.hasOwn(KEYS, key) ? (KEYS[key] as LookName) : null;
}

/** The look after this one, for the three-finger tap. */
export function nextLook(current: LookName): LookName {
  const i = LOOK_ORDER.indexOf(current);
  return LOOK_ORDER[(i + 1) % LOOK_ORDER.length] as LookName;
}
