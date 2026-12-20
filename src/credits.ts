import type { Map as MapLibreMap } from 'maplibre-gl';
import './credits.css';
import type { LookName } from './looks';

/** Who supplies the base map under each look, for the "Powered by" line. Keep in step with looks.ts. */
const PROVIDERS: Record<LookName, { name: string; url: string }> = {
  dark: { name: 'CARTO', url: 'https://carto.com/attributions' },
  white: { name: 'CARTO', url: 'https://carto.com/attributions' },
  satellite: { name: 'Esri', url: 'https://www.esri.com' },
};

const LOGO = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
  <circle cx="12" cy="12" r="9.5"/>
  <ellipse cx="12" cy="12" rx="4.2" ry="9.5"/>
  <path d="M2.5 12h19M4.2 7h15.6M4.2 17h15.6"/>
</svg>`;

function link(href: string, text: string, className?: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = text;
  if (className) a.className = className;
  return a;
}

/**
 * The credit line in the bottom left corner: a mark, "Powered by <provider>" and a "Data attribution"
 * link that opens the full credit text the tile providers ask for. That text is MapLibre's own
 * attribution control (kept on the map, hidden in credits.css), so it stays complete and current.
 *
 * Returns a function to call when the look changes.
 */
export function addCredits(map: MapLibreMap, look: LookName): (look: LookName) => void {
  const bar = document.createElement('div');
  bar.id = 'credits';

  const mark = link('https://maplibre.org', '', 'credits-logo');
  mark.setAttribute('aria-label', 'MapLibre');
  mark.innerHTML = `${LOGO}<span>MapLibre</span>`;

  const powered = document.createElement('span');
  powered.className = 'credits-powered';
  const provider = link('', '', 'credits-provider');
  powered.append('Powered by ', provider);

  const dot = document.createElement('span');
  dot.className = 'credits-dot';
  dot.textContent = '\u2022';
  dot.setAttribute('aria-hidden', 'true');

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'credits-toggle';
  toggle.textContent = 'Data attribution';
  toggle.setAttribute('aria-expanded', 'false');

  const popup = document.createElement('div');
  popup.className = 'credits-popup';
  popup.hidden = true;

  bar.append(mark, powered, dot, toggle, popup);
  document.body.append(bar);

  function fill(): void {
    const source = map.getContainer().querySelector('.maplibregl-ctrl-attrib-inner');
    popup.replaceChildren();
    if (!source) return;
    for (const node of Array.from(source.childNodes)) popup.append(node.cloneNode(true));
    for (const a of Array.from(popup.querySelectorAll('a'))) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
  }

  function setOpen(open: boolean): void {
    if (open) fill();
    popup.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }

  toggle.addEventListener('click', () => setOpen(popup.hidden));
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !popup.hidden) setOpen(false);
  });
  document.addEventListener('pointerdown', e => {
    if (!popup.hidden && !bar.contains(e.target as Node)) setOpen(false);
  });
  // The text changes as the sources load or the look changes: keep an open popup current.
  map.on('sourcedata', () => {
    if (!popup.hidden) fill();
  });

  function setLook(name: LookName): void {
    const p = PROVIDERS[name];
    provider.textContent = p.name;
    provider.href = p.url;
    if (!popup.hidden) fill();
  }
  setLook(look);
  return setLook;
}
