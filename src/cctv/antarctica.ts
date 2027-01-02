// Antarctic and sub-Antarctic station webcams, in the same shape as ./poland.
//
// Only picture addresses seen on the agencies' own pages (2 January 2027) are registered. A camera
// without a `feed_url` still gets its pin, and its card links to `sourcePageUrl`. Do not guess file
// names to fill the gaps.
import type { CctvCamera } from './types';

export interface AntarcticaCamera extends CctvCamera {
  agency: string;
  station: string;
  refreshSeconds: number;
  /** Months (1–12, UTC) the camera runs, both ends included; `from` may be after `to`. */
  seasonalWindow?: { from: number; to: number; label: string };
  credit: string;
  sourcePageUrl: string;
  /** Shipboard: lat/lng is a fallback port, not where the ship is. */
  mobile?: boolean;
}

const USAP = { agency: 'United States Antarctic Program', credit: 'Courtesy U.S. Antarctic Program / NSF', source: 'usap.gov' };
const AAD = { agency: 'Australian Antarctic Program', credit: '© Australian Antarctic Division', source: 'antarctica.gov.au' };
const BAS = { agency: 'British Antarctic Survey', credit: '© British Antarctic Survey', source: 'bas.ac.uk' };
const ANZ = { agency: 'Antarctica New Zealand', credit: '© Antarctica New Zealand', source: 'antarcticanz.govt.nz' };

const MCMURDO = 'https://www.usap.gov/videoclipsandmaps/mcmwebcam.cfm';
const PALMER = 'https://www.usap.gov/videoclipsandmaps/palwebcam.cfm';
const AAD_CAMS = 'https://www.antarctica.gov.au/antarctic-operations/webcams/';
const BAS_CAMS = 'https://www.bas.ac.uk/data/our-data/images/webcams/';
const NZ_CAMS = 'https://www.antarcticanz.govt.nz/scott-base/webcams-weather';

/** The Australian pictures have a new file name each time, so api/_antarctica-cam.ts finds the latest. */
const aad = (station: string) => `/api/camera?kind=antarctica&station=${station}`;

type Entry = Omit<AntarcticaCamera, 'country' | 'city' | 'stream_type' | 'external_url'>;

const ENTRIES: Entry[] = [
  { ...USAP, id: 'aq-mcm-arrival-heights', lat: -77.8300, lng: 166.6630, name: 'McMurdo – Arrival Heights', station: 'McMurdo Station', refreshSeconds: 30, sourcePageUrl: MCMURDO },
  { ...USAP, id: 'aq-mcm-observation-hill', lat: -77.8530, lng: 166.6950, name: 'McMurdo – Observation Hill', station: 'McMurdo Station', refreshSeconds: 30, sourcePageUrl: MCMURDO },
  { ...USAP, id: 'aq-mcm-hut-point', lat: -77.8460, lng: 166.6400, name: 'McMurdo – Hut Point', station: 'McMurdo Station', refreshSeconds: 30, sourcePageUrl: MCMURDO },
  { ...USAP, id: 'aq-mcm-pier', lat: -77.8500, lng: 166.6550, name: 'McMurdo – Pier', station: 'McMurdo Station', refreshSeconds: 30, seasonalWindow: { from: 1, to: 2, label: 'Ship operations, Jan–Feb' }, sourcePageUrl: MCMURDO },
  { ...USAP, id: 'aq-palmer-harbor', lat: -64.7742, lng: -64.0531, name: 'Palmer – Harbor', station: 'Palmer Station', refreshSeconds: 60, sourcePageUrl: PALMER },
  { ...USAP, id: 'aq-palmer-torgersen', lat: -64.7720, lng: -64.0760, name: 'Palmer – Torgersen Island Adélie penguins', station: 'Palmer Station', refreshSeconds: 60, seasonalWindow: { from: 10, to: 2, label: 'Penguin season, Oct–Feb' }, sourcePageUrl: PALMER },

  { ...AAD, id: 'aq-casey', lat: -66.2821, lng: 110.5285, name: 'Casey', station: 'Casey Station', refreshSeconds: 300, feed_url: aad('casey'), sourcePageUrl: `${AAD_CAMS}casey/` },
  { ...AAD, id: 'aq-mawson', lat: -67.6027, lng: 62.8738, name: 'Mawson', station: 'Mawson Station', refreshSeconds: 300, feed_url: aad('mawson'), sourcePageUrl: `${AAD_CAMS}mawson/` },
  { ...AAD, id: 'aq-davis', lat: -68.5764, lng: 77.9674, name: 'Davis', station: 'Davis Station', refreshSeconds: 300, feed_url: aad('davis'), sourcePageUrl: `${AAD_CAMS}davis/` },
  { ...AAD, id: 'aq-macquarie', lat: -54.4997, lng: 158.9360, name: 'Macquarie Island', station: 'Macquarie Island Station', refreshSeconds: 300, sourcePageUrl: AAD_CAMS },
  { ...AAD, id: 'aq-nuyina', lat: -42.8850, lng: 147.3400, name: 'RSV Nuyina (shipboard)', station: 'RSV Nuyina', refreshSeconds: 300, mobile: true, sourcePageUrl: `${AAD_CAMS}rsv-nuyina/` },

  { ...BAS, id: 'aq-halley', lat: -75.5800, lng: -25.5000, name: 'Halley VI', station: 'Halley Research Station', refreshSeconds: 300, feed_url: 'https://legacy.bas.ac.uk/images/webcams/latest/latest.php?cam=halley', sourcePageUrl: `${BAS_CAMS}halley-vi-webcam/` },
  { ...BAS, id: 'aq-rothera', lat: -67.5678, lng: -68.1240, name: 'Rothera', station: 'Rothera Research Station', refreshSeconds: 300, feed_url: 'https://files.bas.ac.uk/webcams/pub/rothera/latest/latest.jpg', sourcePageUrl: `${BAS_CAMS}rothera-webcam/` },
  { ...BAS, id: 'aq-kep', lat: -54.2833, lng: -36.4950, name: 'King Edward Point', station: 'King Edward Point', refreshSeconds: 180, feed_url: 'https://legacy.bas.ac.uk/webteam/sggis_webcam/image.php', sourcePageUrl: `${BAS_CAMS}king-edward-point-webcam/` },
  { ...BAS, id: 'aq-sda', lat: -51.6900, lng: -57.8500, name: 'RRS Sir David Attenborough (shipboard)', station: 'RRS Sir David Attenborough', refreshSeconds: 300, mobile: true, feed_url: 'https://legacy.bas.ac.uk/webcams/rrs_sir_david_attenborough/latest.jpg', sourcePageUrl: `${BAS_CAMS}rrs-sir-david-attenborough-webcam/` },

  { ...ANZ, id: 'aq-scott-base', lat: -77.8491, lng: 166.7682, name: 'Scott Base', station: 'Scott Base', refreshSeconds: 300, sourcePageUrl: NZ_CAMS },
  { ...ANZ, id: 'aq-nz-arrival-heights', lat: -77.8270, lng: 166.6750, name: 'Scott Base – Arrival Heights view', station: 'Scott Base', refreshSeconds: 300, sourcePageUrl: NZ_CAMS },
];

export const ANTARCTICA_CAMERAS: AntarcticaCamera[] = ENTRIES.map(c => ({
  ...c,
  city: c.station,
  country: 'Antarctica',
  stream_type: 'jpg',
  external_url: c.sourcePageUrl,
}));

/** Whether a seasonal camera should be running; one with no window always should. */
export function inSeason(window: AntarcticaCamera['seasonalWindow'], at = new Date()): boolean {
  if (!window) return true;
  const month = at.getUTCMonth() + 1;
  const { from, to } = window;
  return from <= to ? month >= from && month <= to : month >= from || month <= to;
}

export async function fetchAntarcticaCameras(): Promise<AntarcticaCamera[]> {
  return ANTARCTICA_CAMERAS;
}
