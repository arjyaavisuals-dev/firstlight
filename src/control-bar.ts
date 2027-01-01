/**
 * The control bar at the bottom: Search, voice and Visual Presets.
 * Markup is in index.html (#hud-bar); styles in control-bar.css and control-bar-motion.css.
 * Written with Claude, an AI assistant made by Anthropic, from the owner's design.
 *
 * What is wired today:
 *  - Search: type a place name and press Enter (or the arrow). The place is looked up on
 *    OpenStreetMap's Nominatim and the map flies there.
 *  - Visual Presets goes to the next visual filter (Normal, Thermal, NVG, CRT, Noir, Anime), shows
 *    the filter's name in place of "Visual presets" on the bar, and updates the ACTIVE STYLE
 *    readout. This is a stand-in until the filters have their own panel.
 *  - The microphone and its spectrum belong to the AI voice mode (src/voice/voice.ts).
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import './control-bar.css';
import './control-bar-motion.css';
import { FILTER_LABELS, FILTER_ORDER, type FilterId } from './filters/registry';
import { mountStyleIndicator } from './style-indicator';

type Switch = { readonly supported: boolean; get(): FilterId; set(id: FilterId): void };

/** What Nominatim sends back for a place (only the parts used here). */
type Place = {
  lat: string;
  lon: string;
  display_name: string;
  /** [south, north, west, east] */
  boundingbox?: string[];
};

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
/** How long the flight to a searched place takes. */
const FLY_MS = 2800;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

/** Returns a way to set the visual filter that keeps the bar's labels right. */
export function mountControlBar(map: MapLibreMap, filters: Switch): (id: string) => boolean {
  const unavailable = () => false;
  const dock = byId('hudDock');
  const searchForm = byId<HTMLFormElement>('searchForm');
  const searchInput = byId<HTMLInputElement>('searchInput');
  const presetsBtn = byId<HTMLButtonElement>('presetsBtn');
  const toastEl = byId('hud-toast');
  if (!dock || !searchForm || !searchInput || !presetsBtn || !toastEl) return unavailable;

  // The ACTIVE STYLE readout in the top right corner follows the visual filter.
  const styleName = (id: FilterId) => (id === 'normal' ? 'Normal' : FILTER_LABELS[id]);
  const showStyle = mountStyleIndicator(styleName(filters.supported ? filters.get() : 'normal'));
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

  /* ── Search: a place name, then fly there ───────────────────────────────────── */
  // The page's keys (1, 2, 3 switch the map look, and others) must not fire while typing here.
  for (const type of ['keydown', 'keyup', 'keypress']) {
    searchInput.addEventListener(type, event => event.stopPropagation());
  }
  searchInput.addEventListener('keydown', event => {
    if (event.key === 'Escape') searchInput.blur();
  });

  const shortName = (full: string) => (full.split(',')[0] ?? full).trim();

  /** Flies the map to a place: its whole outline if it has one (a country, a city), else a close look. */
  const goTo = (place: Place): boolean => {
    const lat = Number(place.lat);
    const lon = Number(place.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    window.dispatchEvent(new Event('stop-spin')); // the Earth stops turning first
    const box = (place.boundingbox ?? []).map(Number);
    if (box.length === 4 && box.every(Number.isFinite) && (box[3] as number) > (box[2] as number) && (box[1] as number) > (box[0] as number)) {
      const south = box[0] as number;
      const north = box[1] as number;
      const west = box[2] as number;
      const east = box[3] as number;
      map.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        { padding: 90, maxZoom: 15, duration: FLY_MS, essential: true },
      );
    } else {
      map.flyTo({ center: [lon, lat], zoom: 10, duration: FLY_MS, essential: true });
    }
    return true;
  };

  let searchRun = 0;
  let searchAbort: AbortController | null = null;
  const search = async (query: string) => {
    searchAbort?.abort();
    searchAbort = new AbortController();
    const mine = ++searchRun;
    searchForm.classList.add('busy');
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`;
      const res = await fetch(url, { signal: searchAbort.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const hits = (await res.json()) as Place[];
      if (mine !== searchRun) return; // a newer search has taken over
      const hit = hits[0];
      if (!hit || !goTo(hit)) {
        toast('SEARCH // 01 \u2014 NO MATCH');
        return;
      }
      toast(`SEARCH // 01 \u2014 ${shortName(hit.display_name).toUpperCase()}`);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      toast('SEARCH // 01 \u2014 SEARCH FAILED');
    } finally {
      if (mine === searchRun) searchForm.classList.remove('busy');
    }
  };

  searchForm.addEventListener('submit', event => {
    event.preventDefault();
    const query = searchInput.value.trim();
    if (!query) {
      searchInput.focus();
      return;
    }
    pulse(searchForm);
    searchInput.blur(); // puts the keyboard away on a tablet
    void search(query);
  });

  /** Sets a filter and shows its name everywhere. */
  const apply = (next: FilterId) => {
    filters.set(next);
    showStyle(styleName(next));
    window.dispatchEvent(new CustomEvent('filter-change', { detail: next }));
    if (presetsTitle) {
      presetsTitle.textContent = FILTER_LABELS[next].toUpperCase();
      presetsTitle.classList.remove('swap');
      void presetsTitle.offsetWidth; // restart the animation
      presetsTitle.classList.add('swap');
    }
    presetsBtn.setAttribute('aria-label', `Visual presets: ${FILTER_LABELS[next]}`);
    toast(`PRESET // 03 \u2014 ${FILTER_LABELS[next].toUpperCase()}`);
  };

  /* ── Visual Presets: the next filter ────────────────────────────────────────── */
  presetsBtn.addEventListener('click', () => {
    pulse(presetsBtn);
    if (!filters.supported) {
      toast('PRESET // 03 \u2014 FILTERS UNAVAILABLE');
      return;
    }
    const next = FILTER_ORDER[(FILTER_ORDER.indexOf(filters.get()) + 1) % FILTER_ORDER.length] as FilterId;
    apply(next);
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

  return id => {
    if (!filters.supported || !(FILTER_ORDER as readonly string[]).includes(id)) return false;
    apply(id as FilterId);
    return true;
  };
}
