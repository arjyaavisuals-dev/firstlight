/**
 * The control bar at the bottom: Location, voice and Visual Presets.
 * Markup is in index.html (#hud-bar) and styles in control-bar.css.
 * Written with Claude, an AI assistant made by Anthropic, from the owner's design.
 *
 * What is wired today:
 *  - Location shows the coordinates at the centre of the map, live.
 *  - Visual Presets goes to the next visual filter (Normal, Thermal, NVG, CRT, Noir, Anime), shows
 *    the filter's name in place of "Visual presets" on the bar, and updates the ACTIVE STYLE
 *    readout. This is a stand-in until the filters have their own panel.
 *  - The microphone switches the voice look on and off. There is no voice feature yet, so the
 *    spectrum is only drawn, and the cost stays at ~$0.00.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import './control-bar.css';
import { FILTER_LABELS, FILTER_ORDER, type FilterId } from './filters/registry';
import { mountStyleIndicator } from './style-indicator';

type Switch = { readonly supported: boolean; get(): FilterId; set(id: FilterId): void };

const COLS = 16;
const ROWS = 9;
/** The spectrum at rest. */
const STANDBY = [3, 2, 4, 6, 3, 2, 3, 4, 6, 4, 3, 4, 6, 4, 3, 2];
const DESIGN_WIDTH = 1040;
const DESIGN_HEIGHT = 220;
/** On a wide screen the bar takes this share of the screen width (matches the reference). */
const BAR_WIDTH_SHARE = 0.3;
/** On a touch screen (tablet) the bar is a little bigger, whatever the width the browser reports. */
const TOUCH_BAR_WIDTH_SHARE = 0.42;
/** A narrow desktop window also gets a bigger share, easing back to BAR_WIDTH_SHARE by DESKTOP_WIDTH. */
const NARROW_BAR_WIDTH_SHARE = 0.5;
const NARROW_WIDTH = 1024;
const DESKTOP_WIDTH = 1440;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

export function mountControlBar(map: MapLibreMap, filters: Switch): void {
  const dock = byId('hudDock');
  const mic = byId<HTMLButtonElement>('micToggle');
  const badge = byId('stateBadge');
  const voiceText = byId('voiceStatusText');
  const grid = byId('spectrumGrid');
  const locationBtn = byId<HTMLButtonElement>('locationBtn');
  const coords = byId('locationCoords');
  const presetsBtn = byId<HTMLButtonElement>('presetsBtn');
  const toastEl = byId('hud-toast');
  if (!dock || !mic || !badge || !voiceText || !grid || !locationBtn || !coords || !presetsBtn || !toastEl) return;

  // The ACTIVE STYLE readout in the top right corner follows the visual filter.
  const showStyle = mountStyleIndicator(FILTER_LABELS[filters.supported ? filters.get() : 'normal']);
  // The name on the Visual Presets button: it shows the filter's name once a filter has been picked.
  const presetsTitle = presetsBtn.querySelector<HTMLElement>('.wing-title');

  /* ── Toast and button pulse ─────────────────────────────────────────────────── */
  let toastTimer = 0;
  const toast = (message: string) => {
    toastEl.textContent = message;
    toastEl.classList.add('visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('visible'), 2000);
  };
  const pulse = (button: HTMLElement) => {
    button.classList.remove('pulse');
    void button.offsetWidth; // restart the animation
    button.classList.add('pulse');
  };

  /* ── Location: the middle of the map ────────────────────────────────────────── */
  const readCoords = () => {
    const { lng, lat } = map.getCenter().wrap();
    return `${Math.abs(lat).toFixed(1)}\u00b0${lat >= 0 ? 'N' : 'S'} ${Math.abs(lng).toFixed(1)}\u00b0${lng >= 0 ? 'E' : 'W'}`;
  };
  const showCoords = () => {
    const text = readCoords();
    if (coords.textContent !== text) coords.textContent = text;
  };
  showCoords();
  map.on('move', showCoords);
  locationBtn.addEventListener('click', () => {
    pulse(locationBtn);
    toast(`GPS // 01 \u2014 ${readCoords()}`);
  });

  /* ── Visual Presets: the next filter ────────────────────────────────────────── */
  presetsBtn.addEventListener('click', () => {
    pulse(presetsBtn);
    if (!filters.supported) {
      toast('PRESET // 03 \u2014 FILTERS UNAVAILABLE');
      return;
    }
    const next = FILTER_ORDER[(FILTER_ORDER.indexOf(filters.get()) + 1) % FILTER_ORDER.length] as FilterId;
    filters.set(next);
    showStyle(FILTER_LABELS[next]);
    if (presetsTitle) presetsTitle.textContent = FILTER_LABELS[next].toUpperCase();
    presetsBtn.setAttribute('aria-label', `Visual presets: ${FILTER_LABELS[next]}`);
    toast(`PRESET // 03 \u2014 ${FILTER_LABELS[next].toUpperCase()}`);
  });

  /* ── Voice: the spectrum and the ON/OFF look ────────────────────────────────── */
  const columns: HTMLElement[][] = [];
  for (let c = 0; c < COLS; c++) {
    const col = document.createElement('div');
    col.className = 'spectrum-col';
    const segments: HTMLElement[] = [];
    for (let r = 0; r < ROWS; r++) {
      const seg = document.createElement('div');
      seg.className = 'led-segment';
      col.append(seg);
      segments.push(seg);
    }
    grid.append(col);
    columns.push(segments);
  }

  let active = false;
  let tick = 0;
  const heights = [...STANDBY];

  const drawSpectrum = () => {
    for (let c = 0; c < COLS; c++) {
      const level = Math.max(1, Math.min(ROWS, Math.round(heights[c] as number)));
      for (let r = 0; r < ROWS; r++) {
        const seg = columns[c]![r]!;
        const lit = r < level;
        seg.classList.toggle('lit', lit);
        seg.classList.toggle('peak', lit && r === level - 1 && active);
      }
    }
  };

  const animate = () => {
    if (document.hidden) return;
    tick += 0.14;
    for (let c = 0; c < COLS; c++) {
      if (active) {
        const wave = Math.sin(tick * 1.9 + c * 0.55) * 2.4 + Math.cos(tick * 1.3 - c * 0.4) * 1.6;
        const noise = (Math.random() - 0.35) * 3.2;
        heights[c] = (heights[c] as number) + (4.2 + wave + noise - (heights[c] as number)) * 0.48;
      } else {
        const target = (STANDBY[c] as number) + Math.sin(tick * 0.5 + c * 0.65) * 0.85;
        heights[c] = (heights[c] as number) + (target - (heights[c] as number)) * 0.15;
      }
    }
    drawSpectrum();
  };
  drawSpectrum();
  window.setInterval(animate, 95);

  mic.addEventListener('click', () => {
    active = !active;
    dock.classList.toggle('active', active);
    mic.setAttribute('aria-pressed', String(active));
    badge.textContent = active ? 'ON' : 'OFF';
    voiceText.textContent = active ? 'VOICE ACTIVE' : 'VOICE STANDBY';
    toast(active ? 'VOICE CHANNEL: ACTIVE' : 'VOICE CHANNEL: STANDBY');
  });

  /* ── Fit the 1040 by 220 bar to the screen ──────────────────────────────────── */
  const touch = window.matchMedia('(pointer: coarse)');
  const fit = () => {
    const w = window.innerWidth;
    let share: number;
    if (touch.matches) {
      share = TOUCH_BAR_WIDTH_SHARE;
    } else {
      // 0 in a narrow window, 1 in a wide one, easing in between
      const t = Math.max(0, Math.min(1, (w - NARROW_WIDTH) / (DESKTOP_WIDTH - NARROW_WIDTH)));
      share = NARROW_BAR_WIDTH_SHARE + (BAR_WIDTH_SHARE - NARROW_BAR_WIDTH_SHARE) * t;
    }
    const scale = Math.min(
      1,
      (w - 32) / DESIGN_WIDTH,
      (window.innerHeight - 32) / DESIGN_HEIGHT,
      (w * share) / DESIGN_WIDTH,
    );
    document.documentElement.style.setProperty('--hud-scale', String(Math.max(0.32, scale)));
  };
  window.addEventListener('resize', fit);
  fit();
}
