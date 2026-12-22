// The colour key of a raster map (Radar, Humidity, Solar, CAPE): a chamfered HUD panel with a
// spectrum bar that can be scanned. The colours and numbers come from the layer's own palette.
import './raster-legend.css';
import type { SignalState } from './temperature-legend';

type Key = 'radar' | 'humidity' | 'solar' | 'cape';

/** Names for the five equal steps of each scale, low to high. */
const BANDS: Record<Key, string[]> = {
  radar: ['Light', 'Moderate', 'Heavy', 'Intense', 'Extreme'],
  humidity: ['Dry', 'Fair', 'Humid', 'Moist', 'Saturated'],
  solar: ['Low', 'Moderate', 'Strong', 'V. strong', 'Peak'],
  cape: ['Low', 'Moderate', 'High', 'Extreme', 'Severe'],
};

const FONT = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap';

const OUTER = 'M24,14 L220,14 L234,28 L766,28 L780,14 L976,14 L986,24 L986,95 L994,102 L994,198 L986,205 L986,276 L976,286 L790,286 L776,272 L224,272 L210,286 L24,286 L14,276 L14,205 L6,198 L6,102 L14,95 L14,24 Z';
const INNER = 'M34,24 L214,24 L228,38 L772,38 L786,24 L966,24 L976,34 L976,266 L966,276 L796,276 L782,262 L218,262 L204,276 L34,276 L24,266 L24,34 Z';

const frame = `
  <svg class="rl-frame" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
    <path d="${OUTER}" fill="rgba(14,30,38,.9)"/>
    <path d="${OUTER} ${INNER}" fill="#162a34" fill-opacity=".88" fill-rule="evenodd"/>
    <path d="${OUTER}" fill="none" stroke="#4b8b9b" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
    <path d="${INNER}" fill="none" stroke="#2e5f6e" vector-effect="non-scaling-stroke"/>
  </svg>`;

const radar = `
  <svg class="rl-radar" viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="24" cy="24" r="20" fill="#0c1c24" stroke="#4b8b9b" stroke-width="1.2"/>
    <g fill="none" stroke="rgba(75,139,155,.45)"><circle cx="24" cy="24" r="14"/><circle cx="24" cy="24" r="8"/><path d="M4 24H44M24 4V44"/></g>
    <g class="rl-sweep"><path d="M24,24 L24,4 A20,20 0 0,1 41.3,14 Z" fill="#5ce1f5" fill-opacity=".3"/><path d="M24 24V4" stroke="#7be3f0" stroke-width="1.4"/></g>
    <circle cx="24" cy="24" r="2.2" fill="#7be3f0"/>
  </svg>`;

const ruler = '<span class="rl-ruler" aria-hidden="true"></span>';

export function createRasterLegend(options: { key: Key; title: string; unit: string; palette: [number, string][] }) {
  const { key, title, unit, palette } = options;
  if (!document.querySelector(`link[href="${FONT}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONT;
    document.head.append(link);
  }

  const min = palette[0]![0];
  const max = palette.at(-1)![0];
  const span = max - min;
  const bands = BANDS[key];
  const at = (ratio: number) => Math.round(min + ratio * span);
  const stops = palette.map(([v, c]) => `${c} ${(((v - min) / span) * 100).toFixed(2)}%`).join(', ');
  const ticks = Array.from({ length: 11 }, (_, i) => `<i class="${i % 2 ? '' : 'major'}" style="left:${i * 10}%"></i>`).join('');
  const labels = Array.from({ length: 6 }, (_, i) =>
    `<li style="left:${i * 20}%"><b>${at(i / 5)}</b><span>${i ? bands[i - 1] : ''}</span></li>`).join('');

  const el = document.createElement('section');
  el.className = 'rl';
  el.setAttribute('aria-label', `${title} legend, ${unit}`);
  el.innerHTML = `
    ${frame}
    <div class="rl-meta"><span>MET // ${key.toUpperCase()}_DATA</span><span>UNIT // ${unit}</span></div>
    <header>
      ${radar}
      <div class="rl-title">
        <h2>${title} <em>[${unit}]</em></h2>
        <div class="rl-underline" aria-hidden="true"><i></i>/////</div>
      </div>
      <span class="rl-badge"></span>
    </header>
    <div class="rl-assembly">
      ${ruler}
      <div>
        <div class="rl-ticks top" aria-hidden="true">${ticks}</div>
        <div class="rl-housing" tabindex="0" role="slider" aria-label="Read the ${title} scale" aria-valuemin="${min}" aria-valuemax="${max}">
          <output class="rl-tip"><b></b><span></span></output>
          <div class="rl-bar" style="background-image:linear-gradient(90deg, ${stops})"></div>
          <i class="rl-scan" aria-hidden="true"></i>
        </div>
        <div class="rl-ticks bottom" aria-hidden="true">${ticks}</div>
        <ol class="rl-labels">${labels}</ol>
      </div>
      ${ruler}
    </div>
    <p class="rl-foot"></p>`;

  const housing = el.querySelector<HTMLElement>('.rl-housing')!;
  const bar = el.querySelector<HTMLElement>('.rl-bar')!;
  let ratio = 0.5;

  function scan(next: number): void {
    ratio = Math.max(0, Math.min(1, next));
    const value = `${at(ratio)} ${unit}`;
    const band = bands[Math.min(4, Math.floor(ratio * 5))]!;
    housing.style.setProperty('--x', String(ratio));
    housing.setAttribute('aria-valuenow', String(at(ratio)));
    housing.setAttribute('aria-valuetext', `${value}, ${band}`);
    housing.querySelector('.rl-tip b')!.textContent = value;
    housing.querySelector('.rl-tip span')!.textContent = band;
  }

  const point = (e: PointerEvent) => {
    const rect = bar.getBoundingClientRect();
    housing.classList.add('scanning');
    scan((e.clientX - rect.left) / rect.width);
  };
  const release = () => housing.classList.remove('scanning');
  housing.addEventListener('pointerdown', point);
  housing.addEventListener('pointermove', point);
  housing.addEventListener('pointerleave', release);
  housing.addEventListener('pointercancel', release);
  housing.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    scan(ratio + (e.key === 'ArrowRight' ? 0.02 : -0.02));
  });
  scan(ratio);

  function setState(state: SignalState): void {
    el.dataset.state = state;
    el.querySelector('.rl-badge')!.textContent = { load: '[ ACQUIRING ]', ok: '[ GFS // FORECAST ]', fail: '[ NO SIGNAL ]' }[state];
    el.querySelector('.rl-foot')!.textContent = `ATMOSPHERIC MATRIX // ${{ load: 'SYNCING', ok: 'SYSTEM_OK', fail: 'SIGNAL_LOST' }[state]}`;
  }
  setState('load');

  return { el, setState };
}
