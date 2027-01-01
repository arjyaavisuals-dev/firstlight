/**
 * The intelligence HUD: the four corner readouts. Markup, text, sizes and sums are those of
 * God's Eye View's HUD as of September 2026 (src/hud.js and style.css),
 * Copyright (c) 2026 Bilawal Sidhu, MIT License: https://github.com/bilawalsidhu/gods-eye-view
 *
 * The clearance line, mission and orbit numbers are set dressing, as they are there. The
 * coordinates, grid reference, height, sun, view size and clock are real, for this map.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { FilterId } from './filters/registry';
import { PLACES } from './intel-hud-places';
import { toMGRS } from './mgrs';
import './intel-hud.css';

const RAD = Math.PI / 180;
const EARTH_M = 40075016.686;

/** What the HUD calls each filter, and the colour it turns: [text, glow]. */
const MODES: Record<FilterId, [name: string, main: string, glow: string]> = {
  normal: ['NORMAL', 'rgba(0, 255, 255, 0.6)', 'rgba(0, 255, 255, 0.4)'],
  thermal: ['FLIR', 'rgba(255, 255, 255, 0.7)', 'rgba(255, 255, 255, 0.4)'],
  whitehot: ['WHITE HOT', 'rgba(255, 255, 255, 0.7)', 'rgba(255, 255, 255, 0.4)'],
  surveillance: ['NVG', 'rgba(51, 255, 51, 0.8)', 'rgba(51, 255, 51, 0.5)'],
  retro: ['SCOPE', 'rgba(255, 170, 0, 0.8)', 'rgba(255, 170, 0, 0.5)'],
  noir: ['RECON', 'rgba(0, 255, 255, 0.6)', 'rgba(0, 255, 255, 0.4)'],
  anime: ['SYNTHETIC', 'rgba(0, 255, 255, 0.6)', 'rgba(0, 255, 255, 0.4)'],
};

const two = (n: number) => String(n).padStart(2, '0');

function utc(now: Date): string {
  return `${now.getUTCFullYear()}-${two(now.getUTCMonth() + 1)}-${two(now.getUTCDate())} ${two(now.getUTCHours())}:${two(now.getUTCMinutes())}:${two(now.getUTCSeconds())}Z`;
}

function dms(value: number, axis: 'lat' | 'lon'): string {
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minutes = (abs - deg) * 60;
  const min = Math.floor(minutes);
  const sec = ((minutes - min) * 60).toFixed(2).padStart(5, '0');
  const dir = axis === 'lat' ? (value >= 0 ? 'N' : 'S') : value >= 0 ? 'E' : 'W';
  return `${String(deg).padStart(axis === 'lat' ? 2 : 3, '0')}°${two(min)}'${sec}"${dir}`;
}

function sunElevation(lat: number, lon: number, now: Date): number {
  const hours = now.getUTCHours() + now.getUTCMinutes() / 60 + lon / 15;
  const declination = 23.45 * Math.sin(((360 / 365) * (now.getUTCDate() + 30 * now.getUTCMonth() - 81)) * RAD) * RAD;
  const sin = Math.sin(lat * RAD) * Math.sin(declination)
    + Math.cos(lat * RAD) * Math.cos(declination) * Math.cos((hours - 12) * 15 * RAD);
  return Math.asin(Math.max(-1, Math.min(1, sin))) / RAD;
}

/** Where the camera is: the point under it and its height, worked out from the map's view. */
function camera(map: MapLibreMap) {
  const centre = map.getCenter();
  const pitch = map.getPitch();
  const metresPerPixel = (EARTH_M * Math.cos(centre.lat * RAD)) / (512 * 2 ** map.getZoom());
  // MapLibre's field of view puts the camera one and a half screen heights from the centre.
  const distance = 1.5 * map.getContainer().clientHeight * metresPerPixel;
  const back = (distance * Math.sin(pitch * RAD)) / (EARTH_M / 360);
  const bearing = map.getBearing() * RAD;
  const lat = Math.max(-90, Math.min(90, centre.lat - back * Math.cos(bearing)));
  const raw = centre.lng - (back * Math.sin(bearing)) / Math.max(0.05, Math.cos(centre.lat * RAD));
  const lon = ((((raw + 180) % 360) + 360) % 360) - 180;
  return { lat, lon, altM: distance * Math.cos(pitch * RAD), ona: pitch };
}

function region(lat: number, lon: number): string {
  if (lat > 72) return 'ARCTIC';
  if (lat < -60) return 'ANTARCTIC';
  if (lat >= 5 && lat <= 83 && lon >= -170 && lon <= -50) return 'NORTH AMERICA';
  if (lat >= -60 && lat <= 15 && lon >= -90 && lon <= -30) return 'SOUTH AMERICA';
  if (lat >= 34 && lat <= 72 && lon >= -25 && lon <= 45) return 'EUROPE';
  if (lat >= -35 && lat <= 38 && lon >= -20 && lon <= 55) return 'AFRICA';
  if (lat >= 5 && lat <= 80 && lon >= 45 && lon <= 180) return 'ASIA';
  if (lat >= -50 && lat <= 5 && lon >= 110 && lon <= 180) return 'OCEANIA';
  return lat >= 0 ? 'NORTHERN OCEANIC GRID' : 'SOUTHERN OCEANIC GRID';
}

/** "NEAR" a landmark within 150 km, otherwise the sector. */
function locality(lat: number, lon: number): string {
  let best = '';
  let bestKm = 150;
  for (const [poi, city, pLat, pLon] of PLACES) {
    const a = Math.sin(((pLat - lat) * RAD) / 2) ** 2
      + Math.cos(lat * RAD) * Math.cos(pLat * RAD) * Math.sin(((pLon - lon) * RAD) / 2) ** 2;
    const km = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    if (km <= bestKm) {
      bestKm = km;
      best = `NEAR ${poi.toUpperCase()} (${city.toUpperCase()}) ${Math.round(km)}KM`;
    }
  }
  return best || `SECTOR ${Math.abs(lat).toFixed(2)}${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}${lon >= 0 ? 'E' : 'W'}`;
}

export function addIntelHud(map: MapLibreMap): void {
  const between = (from: number, span: number) => from + Math.floor(Math.random() * span);
  const root = document.createElement('div');
  root.id = 'intel-hud';
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = `
    <div class="hud-corner hud-top-left">
      <div class="hud-bracket">┌</div>
      <div class="hud-content">
        <div class="hud-classification">TOP SECRET // SI-TK // NOFORN</div>
        <div class="hud-system">KH11-${between(4000, 200)}  OPS-${between(4100, 100)}</div>
        <div class="hud-mode" id="hud-mode">NORMAL</div>
        <div class="hud-summary-wrap">
          <div class="hud-summary-label">SUMMARY</div>
          <div class="hud-summary" id="hud-summary">Awaiting telemetry...</div>
        </div>
      </div>
    </div>
    <div class="hud-corner hud-top-right">
      <div class="hud-content">
        <div class="hud-rec"><span id="hud-rec-dot">●</span> REC  <span id="hud-timestamp"></span></div>
        <div class="hud-orbital">ORB: ${between(47000, 1000)}  PASS: DESC-${between(100, 200)}</div>
      </div>
      <div class="hud-bracket">┐</div>
    </div>
    <div class="hud-corner hud-bottom-left">
      <div class="hud-bracket">└</div>
      <div class="hud-content">
        <div id="hud-mgrs">MGRS: ---</div>
        <div id="hud-latlon"></div>
      </div>
    </div>
    <div class="hud-corner hud-bottom-right">
      <div class="hud-content">
        <div id="hud-gsd"></div>
        <div id="hud-alt"></div>
        <div class="hud-ais-vessel">AIS: --</div>
      </div>
      <div class="hud-bracket">┘</div>
    </div>`;
  document.body.append(root);

  // A line is only written when its text changes.
  const line = (id: string) => {
    const el = root.querySelector<HTMLElement>(`#${id}`)!;
    return (text: string) => { if (el.textContent !== text) el.textContent = text; };
  };
  const [mode, summary, stamp, mgrs, latlon, gsd, alt] = ['hud-mode', 'hud-summary', 'hud-timestamp', 'hud-mgrs', 'hud-latlon', 'hud-gsd', 'hud-alt'].map(line);
  const dot = root.querySelector<HTMLElement>('#hud-rec-dot')!;

  function update(): void {
    if (document.hidden) return;
    const now = new Date();
    const { lat, lon, altM, ona } = camera(map);
    const sun = sunElevation(lat, lon, now);
    mgrs(`MGRS: ${toMGRS(lat, lon) ?? '---'}`);
    latlon(`${dms(lat, 'lat')} ${dms(lon, 'lon')}`);
    // Ground sample distance and its image rating, both estimated from the height.
    const metres = Math.max(0.01, altM * 0.000375);
    const niirs = Math.max(0, Math.min(9, 10.25 - 3.32 * Math.log10(metres * 39.37)));
    gsd(`GSD: ${metres.toFixed(2)}m  NIIRS: ${niirs.toFixed(1)}`);
    alt(`ALT: ${Math.round(altM)}m   SUN: ${sun.toFixed(1)}° EL`);

    const band = altM < 1200 ? 'STREET' : altM < 5000 ? 'CITY' : altM < 30000 ? 'METRO' : altM < 250000 ? 'REGIONAL' : 'GLOBAL';
    const bounds = map.getBounds();
    const width = Math.abs(bounds.getEast() - bounds.getWest());
    const widthKm = Math.min(width, 360) * 111 * Math.cos(lat * RAD);
    const heightKm = Math.abs(bounds.getNorth() - bounds.getSouth()) * 111;
    const offset = Math.round(lon / 15);
    const height = altM >= 1000 ? `${(altM / 1000).toFixed(1)}KM` : `${Math.round(altM)}M`;
    summary(`${root.querySelector('#hud-mode')!.textContent} ${band} ${locality(lat, lon)} | ${region(lat, lon)} | ALT ${height} | WINDOW ${Math.max(1, Math.round(widthKm))}x${Math.max(1, Math.round(heightKm))}KM | SUN ${sun.toFixed(0)}° | ONA ${ona.toFixed(0)}° | UTC${offset >= 0 ? '+' : ''}${offset}`);
  }

  window.addEventListener('filter-change', event => {
    const [name, main, glow] = MODES[(event as CustomEvent<FilterId>).detail];
    mode(name);
    root.style.setProperty('--hud-color', main);
    root.style.setProperty('--hud-glow', glow);
    update();
  });

  const clock = () => stamp(utc(new Date()));
  clock();
  update();
  window.setInterval(clock, 1000);
  window.setInterval(update, 250);
  let shown = true;
  window.setInterval(() => {
    shown = !shown;
    dot.style.visibility = shown ? 'visible' : 'hidden';
  }, 800);
}
