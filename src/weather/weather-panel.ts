// The Weather panel, on the right. The design of the original's right-hand weather cards (Bilawal-gods-eye,
// src/ui/styles/weather.css: the `.rail-card` header, compact lines, settings and chips, legend, result and
// tiles) copied as it is, in `weather.css`; this file builds the cards. It will be redesigned later.
import './weather.css';
import { PLAY_RATES_MS, moveWorldTime, type LocalWorldClock, type WeatherClock } from './weather-clock';
import type { Chip, RowControls, WeatherLayer, WeatherParams } from './weather-layer';
import { compass, weatherConditionText, type ReadoutState } from './weather-readout';
import { t } from './weather-text';

const STORE = 'firstlight.weather';

type Saved = { collapsed: boolean; open: string[] };

function readSaved(): Saved {
  const out: Saved = { collapsed: true, open: ['here'] };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    if (typeof saved?.collapsed === 'boolean') out.collapsed = saved.collapsed;
    if (Array.isArray(saved?.open)) out.open = saved.open.filter((id: unknown): id is string => typeof id === 'string');
  } catch {
    /* storage blocked or corrupt */
  }
  return out;
}

type Kid = Node | string | null | false | undefined;

/** A small element builder: text is always text, never markup. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: { class?: string; text?: string; attrs?: Record<string, string>; title?: string } = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.title) node.title = props.title;
  for (const [name, value] of Object.entries(props.attrs ?? {})) node.setAttribute(name, value);
  for (const kid of kids) if (kid) node.append(kid);
  return node;
}

/** What names a control across a rebuild of the cards, so keyboard focus can be put back on it. */
function focusKey(node: HTMLElement): string | null {
  const { act, layer, params, time, param } = node.dataset;
  return act ? [act, layer, params, time, param].join('|') : null;
}

export type WeatherPanel = {
  el: HTMLElement;
  invalidate(): void;
  setReadout(state: ReadoutState): void;
  isShown(): boolean;
  onShownChange(listener: () => void): void;
  onRefresh(listener: () => void): void;
};

export function createWeatherPanel({
  layers,
  clock,
  world,
  toggle,
}: {
  layers: WeatherLayer[];
  clock: WeatherClock;
  world: LocalWorldClock;
  toggle: (layer: WeatherLayer) => void;
}): WeatherPanel {
  const saved = readSaved();
  const open = new Set(saved.open);
  let collapsed = saved.collapsed;
  let readout: ReadoutState = { reading: null, failed: false, zone: null, freshnessAt: null, pending: false };
  /** The last reading that came in, kept dim while the next is read. */
  let lastGood: ReadoutState['reading'] = null;
  let frame = 0;
  let dragging = false;
  let dirtyAfterDrag = false;
  /** What the cards last drawn said: a rebuild that would say the same is skipped. */
  let drawn = '';
  const shownListeners: Array<() => void> = [];
  const refreshListeners: Array<() => void> = [];

  const root = h('aside', { attrs: { id: 'weather-panel', 'data-panel-id': 'weather', 'aria-label': 'Weather' } });
  const collapse = h('button', { class: 'panel-collapse-btn', attrs: { type: 'button', 'aria-controls': 'weather-body' } });
  const body = h('div', { class: 'weather-panel-body', attrs: { id: 'weather-body' } });
  root.append(
    h('div', { class: 'panel-glow' }),
    h(
      'div',
      { class: 'weather-panel-inner' },
      h('div', { class: 'panel-header' }, h('span', { class: 'panel-title', text: 'WEATHER' }), h('span', { class: 'panel-divider' }), collapse),
      body,
    ),
  );

  function persist(): void {
    try {
      localStorage.setItem(STORE, JSON.stringify({ collapsed, open: [...open] } satisfies Saved));
    } catch {
      /* storage blocked */
    }
  }

  const encode = (params: WeatherParams) => JSON.stringify(params);

  function chip(layer: WeatherLayer, entry: Chip): HTMLButtonElement {
    return h('button', {
      class: `data-toggle-chip${entry.active ? ' active' : ''}`,
      text: entry.label,
      title: entry.title,
      attrs: { type: 'button', 'data-act': 'param', 'data-layer': layer.id, 'data-params': encode(entry.params), 'aria-pressed': String(Boolean(entry.active)), ...(entry.disabled ? { disabled: '' } : {}) },
    });
  }

  function legend(controls: RowControls): HTMLElement | null {
    if (!controls.legend.length) return null;
    const ramp = h('div', { class: 'rail-card-ramp' });
    ramp.style.background = `linear-gradient(90deg, ${controls.legend.map(entry => entry.color).join(', ')})`;
    return h(
      'div',
      { class: 'rail-card-legend' },
      ramp,
      h('div', { class: 'rail-card-scale', text: `${controls.legend[0]!.label} – ${controls.legend.at(-1)!.label} ${controls.summary.units}` }),
      ...controls.legend.map(entry => {
        const swatch = h('span', { class: 'rail-card-legend-swatch' });
        swatch.style.background = entry.color;
        return h('div', { class: 'rail-card-legend-entry', title: entry.blurb }, swatch, h('span', { class: 'rail-card-line', text: entry.blurb }));
      }),
    );
  }

  function layerCard(layer: WeatherLayer): HTMLElement {
    const on = layer.isEnabled();
    const stats = layer.getStats();
    const isOpen = on && open.has(layer.id);
    const card = h('section', { class: `rail-card${isOpen ? ' is-open' : ''}`, attrs: { 'data-card': layer.id, 'data-open': String(isOpen) } });
    const controls = on ? layer.getRowControls() : null;
    const state = !on ? 'OFF' : stats.error && !stats.count ? 'ERROR' : stats.loading && !stats.count ? 'LOADING' : 'ON';
    card.append(
      h(
        'div',
        { class: 'rail-card-header' },
        h(
          'button',
          { class: 'rail-card-heading', attrs: { type: 'button', 'data-act': 'card', 'data-layer': layer.id, 'aria-expanded': String(isOpen), ...(on ? {} : { disabled: '' }) } },
          h('span', { class: 'data-icon', text: layer.icon, attrs: { 'aria-hidden': 'true' } }),
          h('span', { class: 'rail-card-title', text: controls?.summary.label ?? layer.name }),
          on && h('span', { class: 'rail-card-disclosure', text: isOpen ? '▾' : '▸' }),
        ),
        h('button', { class: `panel-layer-toggle${on ? ' active' : ''}`, text: state, attrs: { type: 'button', 'data-act': 'layer', 'data-layer': layer.id, 'aria-pressed': String(on), 'aria-label': `${layer.name}: ${state}` } }),
        controls && !isOpen && h('div', { class: 'rail-card-compact', text: controls.summary.detail }),
        controls && !isOpen && controls.summary.status && h('div', { class: 'rail-card-compact status', text: controls.summary.status }),
      ),
    );
    if (!controls || !isOpen) return card;

    const inner = h('div', { class: 'rail-card-body' });
    inner.append(h('div', { class: 'rail-card-compact', text: controls.summary.detail }));
    if (controls.summary.status) inner.append(h('div', { class: 'rail-card-compact status', text: controls.summary.status }));
    inner.append(h('div', { class: 'rail-card-line', text: controls.summary.coverage }));

    const settings = h('div', { class: 'rail-card-settings' });
    for (const setting of controls.summary.settings) {
      settings.append(
        h('div', { class: 'rail-card-setting' }, h('span', { class: 'rail-card-setting-label', text: setting.label }), h('div', { class: 'rail-card-chips' }, ...setting.chips.map(entry => chip(layer, entry)))),
      );
      const range = setting.range;
      if (range) {
        const input = h('input', {
          attrs: { type: 'range', min: String(range.min), max: String(range.max), step: String(range.step), value: String(range.value), 'aria-label': range.ariaLabel, 'data-act': 'range', 'data-layer': layer.id, 'data-param': range.param },
        });
        const output = h('output', { class: 'rail-card-setting-range-value', text: `${range.value}${range.unit}` });
        settings.append(h('div', { class: 'rail-card-setting' }, h('span'), h('div', { class: 'rail-card-setting-range-row' }, h('span', { class: 'rail-card-setting-range-label', text: range.label }), input, output)));
      }
    }
    inner.append(settings);
    inner.append(legend(controls));
    inner.append(h('div', { class: 'rail-card-lines' }, ...controls.info.split('\n').map(line => h('div', { class: 'rail-card-line', text: line })), h('div', { class: 'rail-card-line', text: controls.infoTitle })));
    if (controls.summary.actions.length) inner.append(h('div', { class: 'rail-card-actions' }, ...controls.summary.actions.map(entry => chip(layer, entry))));
    inner.append(h('div', { class: 'rail-card-line', text: `${t('Source')}: ${stats.source}` }));
    card.append(inner);
    return card;
  }

  function timeCard(): HTMLElement {
    const state = clock.getState();
    const worldState = world.getState();
    const live = state.mode === 'latest';
    const stamp = state.target ? `${state.target.slice(8, 10)}/${state.target.slice(5, 7)} ${state.target.slice(11, 16)} UTC` : '';
    const rate = world.getRate();
    const action = (act: string, label: string, title: string, active = false) =>
      h('button', { class: `data-toggle-chip${active ? ' active' : ''}`, text: label, title, attrs: { type: 'button', 'data-act': 'time', 'data-time': act, 'aria-pressed': String(active) } });
    return h(
      'section',
      { class: 'rail-card is-open', attrs: { 'data-card': 'time' } },
      h('div', { class: 'rail-card-header' }, h('div', { class: 'rail-card-heading' }, h('span', { class: 'data-icon', text: '◷', attrs: { 'aria-hidden': 'true' } }), h('span', { class: 'rail-card-title', text: 'Time' })), h('span', { class: 'rail-card-badge rail-card-line', text: live ? 'LIVE' : 'HISTORY' })),
      h(
        'div',
        { class: 'rail-card-body' },
        h('div', { class: 'rail-card-compact', text: live ? t('Latest observations') : `${t('History')} · ${stamp}` }),
        h(
          'div',
          { class: 'rail-card-actions' },
          action('back', '‹ Step', t('Previous observation')),
          action('play', worldState.playing ? '❚❚ Pause' : '▶ Play', worldState.playing ? t('Pause history playback') : t('Play the last hours of observations'), worldState.playing),
          action('forward', 'Step ›', t('Next observation')),
          action('live', 'Live', t('Back to the latest observations'), live),
          action('rate', `${Math.round(rate / 60_000)} min/s`, t('Playback speed')),
        ),
      ),
    );
  }

  function hereCard(): HTMLElement {
    const isOpen = open.has('here');
    const reading = readout.reading ?? lastGood;
    const card = h('section', { class: `rail-card${isOpen ? ' is-open' : ''}`, attrs: { 'data-card': 'here', 'data-open': String(isOpen) } });
    const status = readout.pending ? t('Reading…') : readout.failed ? t('Weather unavailable here') : reading && !readout.reading ? t('Move the map to read again') : '';
    card.append(
      h(
        'div',
        { class: 'rail-card-header' },
        h('button', { class: 'rail-card-heading', attrs: { type: 'button', 'data-act': 'card', 'data-layer': 'here', 'aria-expanded': String(isOpen) } }, h('span', { class: 'data-icon', text: '⌖', attrs: { 'aria-hidden': 'true' } }), h('span', { class: 'rail-card-title', text: 'Weather here' }), h('span', { class: 'rail-card-disclosure', text: isOpen ? '▾' : '▸' })),
        !isOpen && h('div', { class: 'rail-card-compact', text: reading ? `${Math.round(reading.temperatureC)}°C · ${weatherConditionText(reading.code)}` : t('At the middle of the map') }),
      ),
    );
    if (!isOpen) return card;
    const inner = h('div', { class: 'rail-card-body' });
    if (!reading) {
      inner.append(h('div', { class: 'rail-card-line', text: status || t('Hold the map still to read the weather at its middle. A turning globe is read once you touch it.') }));
    } else {
      const offset = (readout.zone?.utcOffsetSeconds ?? reading.utcOffsetSeconds ?? 0) * 1000;
      const local = reading.observedAt ? new Date(Date.parse(reading.observedAt) + offset).toISOString().slice(11, 16) : null;
      const tile = (label: string, value: string | null, wide = false) => (value === null ? null : h('div', { class: `rail-card-tile${wide ? ' is-wide' : ''}` }, h('span', { class: 'rail-card-tile-swatch' }), h('strong', { text: value }), h('span', { text: label })));
      const wind = reading.windMs === null ? null : `${reading.windMs.toFixed(1)} m/s ${compass(reading.windDeg)}`.trim();
      inner.append(
        h(
          'div',
          { class: `rail-card-result is-lead${readout.reading ? '' : ' is-stale'}` },
          h('div', { class: 'rail-card-result-header' }, h('span', { class: 'panel-title', text: weatherConditionText(reading.code) })),
          h('div', { class: 'rail-card-lines' }, h('div', { class: 'rail-card-line', text: [local ? `${t('Observed')} ${local}${readout.zone?.timeZone ?? reading.timeZone ? ` ${readout.zone?.timeZone ?? reading.timeZone}` : ''}` : '', status].filter(Boolean).join(' · ') })),
        ),
        h(
          'div',
          { class: 'rail-card-tiles' },
          h('h4', {}, h('span', { text: 'Conditions' }), h('span', { class: 'rail-card-tiles-sub', text: 'at the map centre' })),
          h(
            'div',
            { class: 'rail-card-tiles-grid' },
            tile('Temperature', `${Math.round(reading.temperatureC)}°C`, true),
            tile('Feels like', reading.apparentC === null ? null : `${Math.round(reading.apparentC)}°C`),
            tile('Humidity', reading.humidity === null ? null : `${Math.round(reading.humidity)}%`),
            tile('Wind', wind),
            tile('Cloud', reading.cloud === null ? null : `${Math.round(reading.cloud)}%`),
            tile('Rain', reading.precipMm === null ? null : `${reading.precipMm} mm`),
            tile('Pressure', reading.pressureHpa === null ? null : `${Math.round(reading.pressureHpa)} hPa`),
          ),
        ),
      );
    }
    inner.append(
      h('div', { class: 'rail-card-actions' }, h('button', { class: 'data-toggle-chip', text: 'Read map centre', attrs: { type: 'button', 'data-act': 'read' }, title: t('Stop the globe turning and read the weather at its middle') })),
      h('div', { class: 'rail-card-line', text: `${t('Source')}: Open-Meteo` }),
    );
    card.append(inner);
    return card;
  }

  function render(): void {
    frame = 0;
    root.dataset.collapsed = String(collapsed);
    collapse.textContent = collapsed ? '+' : '−';
    collapse.setAttribute('aria-expanded', String(!collapsed));
    const words = `${collapsed ? 'Expand' : 'Collapse'} WEATHER`;
    collapse.setAttribute('aria-label', words);
    collapse.title = words;
    if (collapsed) {
      // Opened again, it is built afresh.
      drawn = '';
      return;
    }
    // A slider being dragged keeps its element until it is let go.
    if (dragging) {
      dirtyAfterDrag = true;
      return;
    }
    const cards: HTMLElement[] = [hereCard()];
    if (layers.some(layer => layer.isEnabled())) cards.push(timeCard());
    for (const layer of layers) cards.push(layerCard(layer));
    // Nothing has changed: leave the cards as they are, so a press that is under way is not lost and the
    // keyboard keeps its place.
    const next = cards.map(card => card.outerHTML).join('');
    if (next === drawn) return;
    drawn = next;
    const top = body.scrollTop;
    const focused = document.activeElement instanceof HTMLElement && body.contains(document.activeElement) ? focusKey(document.activeElement) : null;
    body.replaceChildren(...cards);
    body.scrollTop = top;
    if (focused) [...body.querySelectorAll<HTMLElement>('[data-act]')].find(node => focusKey(node) === focused)?.focus({ preventScroll: true });
  }

  function invalidate(): void {
    if (!frame) frame = requestAnimationFrame(render);
  }

  const layerById = (id: string | undefined) => layers.find(layer => layer.id === id);

  body.addEventListener('click', event => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!target || !body.contains(target)) return;
    const act = target.dataset.act;
    if (act === 'card') {
      const id = target.dataset.layer!;
      if (open.has(id)) open.delete(id);
      else open.add(id);
      persist();
      invalidate();
      if (id === 'here') shownListeners.forEach(listener => listener());
    } else if (act === 'layer') {
      const layer = layerById(target.dataset.layer);
      if (!layer) return;
      toggle(layer);
      if (layer.isEnabled()) open.add(layer.id);
      persist();
      invalidate();
    } else if (act === 'param') {
      const layer = layerById(target.dataset.layer);
      if (!layer) return;
      try {
        layer.setParams(JSON.parse(target.dataset.params ?? '{}') as WeatherParams);
      } catch {
        /* a chip with bad parameters does nothing */
      }
      invalidate();
    } else if (act === 'time') {
      const move = target.dataset.time;
      const canPlay = clock.getState().products.some(product => !product.suspended);
      const frames = clock.getTimeline();
      if (move === 'play') moveWorldTime(world, frames, { play: true }, canPlay);
      else if (move === 'live') moveWorldTime(world, frames, { latest: true }, canPlay);
      else if (move === 'back') moveWorldTime(world, frames, { step: -1 }, canPlay);
      else if (move === 'forward') moveWorldTime(world, frames, { step: 1 }, canPlay);
      else if (move === 'rate') world.setRate(PLAY_RATES_MS[(PLAY_RATES_MS.findIndex(rate => rate === world.getRate()) + 1) % PLAY_RATES_MS.length]!);
      invalidate();
    } else if (act === 'read') {
      refreshListeners.forEach(listener => listener());
    }
  });

  // The cloud filter: the value follows the slider as it moves, and is applied when it is let go.
  body.addEventListener('input', event => {
    const input = event.target as HTMLInputElement;
    if (input.dataset.act !== 'range') return;
    const output = input.parentElement?.querySelector('output');
    if (output) output.textContent = `${input.value}%`;
  });
  body.addEventListener('change', event => {
    const input = event.target as HTMLInputElement;
    if (input.dataset.act !== 'range') return;
    const layer = layerById(input.dataset.layer);
    if (layer && input.dataset.param === 'infrared') layer.setParams({ infrared: Number(input.value) });
    dragging = false;
    invalidate();
  });
  body.addEventListener('pointerdown', event => {
    if ((event.target as HTMLElement).dataset?.act === 'range') dragging = true;
  });
  window.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    if (dirtyAfterDrag) {
      dirtyAfterDrag = false;
      invalidate();
    }
  });

  collapse.addEventListener('click', () => {
    collapsed = !collapsed;
    persist();
    render();
    shownListeners.forEach(listener => listener());
  });

  // Ages move on their own.
  window.setInterval(() => {
    if (!collapsed && !document.hidden && !dragging) invalidate();
  }, 30_000);
  clock.subscribe(invalidate);
  render();

  return {
    el: root,
    invalidate,
    setReadout(state) {
      readout = state;
      if (state.reading) lastGood = state.reading;
      invalidate();
    },
    isShown: () => !collapsed && open.has('here'),
    onShownChange: listener => void shownListeners.push(listener),
    onRefresh: listener => void refreshListeners.push(listener),
  };
}
