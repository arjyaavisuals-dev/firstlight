// The escort mission's controls: an "Escort" button at the top right that opens a card. Before the
// flight the card picks the two airports; throughout it picks the lead aircraft, the formation and
// the model, paint and height of each escort the formation has a place for, and the card's footer
// launches, pauses or ends the flight. It only draws and reports choices: mission.ts acts on them.
import './mission.css';
import { FORMATIONS, MAX_ESCORTS, MAX_SPACING, MIN_SPACING, STACKS, escortCount, slotNames } from './formation';
import { PAINTS, airportByIcao, findAirport, type AirportChoice, type MissionConfig, type PaintId } from './mission-config';
import { CRUISE_KT, WARPS, flightTimeS, formatDuration, formatKm } from './mission-flight';
import { MIN_ROUTE_M, distanceM } from './mission-route';
import { pickChoice, type ModelChoice } from './plane-3d-models';

export type MissionStatus = {
  /** "JFK → LHR". */
  route: string;
  /** 0 at the start, 1 at the end. */
  progress: number;
  remainingM: number;
  /** Seconds of real time to arrival at the current warp. */
  etaS: number;
  arrived: boolean;
  paused: boolean;
};

export interface MissionPanel {
  setModels(leads: readonly ModelChoice[], escorts: readonly ModelChoice[]): void;
  /** Before the flight, or during it. */
  setMode(mode: 'idle' | 'flying'): void;
  setStatus(status: MissionStatus): void;
  /** A line under the controls, such as why the flight cannot start; null clears it. */
  setMessage(text: string | null): void;
  open(): void;
  close(): void;
  isOpen(): boolean;
}

type Handlers = {
  airports: readonly AirportChoice[];
  config: MissionConfig;
  onChange(config: MissionConfig): void;
  onLaunch(config: MissionConfig): void;
  onEnd(): void;
  onPause(paused: boolean): void;
  onRestart(): void;
};

const cloneConfig = (c: MissionConfig): MissionConfig => ({ ...c, escorts: c.escorts.map(e => ({ ...e })) });

function option(value: string, label?: string): HTMLOptionElement {
  const o = document.createElement('option');
  o.value = value;
  if (label !== undefined) o.textContent = label;
  return o;
}

/** Fill a select with items, keeping `value` if it is one of them and taking the first otherwise. */
function fill(select: HTMLSelectElement, items: readonly { value: string; label: string }[], value: string): void {
  select.replaceChildren(...items.map(i => option(i.value, i.label)));
  select.value = items.some(i => i.value === value) ? value : items[0]?.value ?? '';
}

/** A row of buttons of which one is pressed. Returns what redraws it when the value changed from outside. With `wrap`, a row too long for the card goes on to a second line. */
function segmented<T extends string | number>(
  host: HTMLElement,
  items: readonly { value: T; label: string }[],
  current: () => T,
  pick: (value: T) => void,
  wrap = false,
): () => void {
  if (wrap) host.classList.add('ms-wrap');
  const buttons = items.map(item => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = item.label;
    b.addEventListener('click', () => {
      pick(item.value);
      refresh();
    });
    host.append(b);
    return { item, b };
  });
  const refresh = () => {
    for (const { item, b } of buttons) b.setAttribute('aria-pressed', String(item.value === current()));
  };
  refresh();
  return refresh;
}

export function createMissionPanel(o: Handlers): MissionPanel {
  const config = cloneConfig(o.config);
  let paused = false;
  /** Whether what is in each airport box is an airport from the list. */
  const resolved = { from: false, to: false };

  const button = document.createElement('button');
  button.id = 'mission-open';
  button.type = 'button';
  button.textContent = 'Escort';
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'mission');

  const root = document.createElement('section');
  root.id = 'mission';
  root.hidden = true;
  root.dataset.mode = 'idle';
  root.setAttribute('aria-label', 'Escort mission');
  root.innerHTML = `
    <header><h2>Escort mission</h2><button type="button" class="ms-x" data-act="close" aria-label="Close">&times;</button></header>
    <div class="ms-body">
      <div class="ms-only-idle">
        <label class="ms-field"><span>From</span><input type="text" data-k="from" list="ms-airports" autocomplete="off" spellcheck="false" placeholder="City or airport code"></label>
        <label class="ms-field"><span>To</span><input type="text" data-k="to" list="ms-airports" autocomplete="off" spellcheck="false" placeholder="City or airport code"></label>
        <button type="button" class="ms-swap" data-act="swap">Swap airports</button>
        <p class="ms-route" data-k="route"></p>
      </div>
      <div class="ms-only-flying">
        <p class="ms-title" data-k="title"></p>
        <div class="ms-bar" role="progressbar" aria-label="Flight progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i data-k="fill"></i></div>
        <p class="ms-stats" data-k="stats"></p>
      </div>
      <label class="ms-field"><span>Aircraft</span><select data-k="lead"></select></label>
      <div class="ms-group"><span class="ms-label">Formation</span><div class="ms-seg" data-k="formation"></div></div>
      <p class="ms-note" data-k="count"></p>
      <label class="ms-field"><span>Spacing</span><input type="range" data-k="spacing" min="${MIN_SPACING}" max="${MAX_SPACING}" step="0.05"></label>
      <div class="ms-escorts"></div>
      <div class="ms-group"><span class="ms-label">Time</span><div class="ms-seg" data-k="warp"></div></div>
      <p class="ms-msg" data-k="msg" role="status"></p>
    </div>
    <footer>
      <button type="button" class="ms-go ms-only-idle" data-act="launch">Launch</button>
      <button type="button" class="ms-ghost ms-only-flying" data-act="pause">Pause</button>
      <button type="button" class="ms-ghost ms-only-flying" data-act="restart" hidden>Fly again</button>
      <button type="button" class="ms-stop ms-only-flying" data-act="end">End mission</button>
    </footer>`;

  const list = document.createElement('datalist');
  list.id = 'ms-airports';
  list.append(...o.airports.map(a => option(a.label)));
  document.body.append(button, root, list);

  const q = <T extends HTMLElement>(selector: string): T => root.querySelector<T>(selector)!;
  const fromInput = q<HTMLInputElement>('[data-k="from"]');
  const toInput = q<HTMLInputElement>('[data-k="to"]');
  const routeEl = q<HTMLElement>('[data-k="route"]');
  const launch = q<HTMLButtonElement>('[data-act="launch"]');
  const pause = q<HTMLButtonElement>('[data-act="pause"]');
  const restart = q<HTMLButtonElement>('[data-act="restart"]');
  const leadSelect = q<HTMLSelectElement>('[data-k="lead"]');
  const spacing = q<HTMLInputElement>('[data-k="spacing"]');
  const message = q<HTMLElement>('[data-k="msg"]');
  const countNote = q<HTMLElement>('[data-k="count"]');
  const inputs = { from: fromInput, to: toInput };

  const changed = () => o.onChange(cloneConfig(config));

  // ── Route ───────────────────────────────────────────────────────────────────────────────────────────────────────
  const airport = (which: 'from' | 'to') => (resolved[which] ? airportByIcao(o.airports, config[which]) : null);

  function showRoute(): void {
    const a = airport('from');
    const b = airport('to');
    let text: string;
    let ok = false;
    if (!a || !b) {
      text = 'Pick both airports from the list.';
    } else if (distanceM(a, b) < MIN_ROUTE_M) {
      text = 'Pick two airports that are further apart.';
    } else {
      ok = true;
      const t = flightTimeS(distanceM(a, b));
      text = `${formatKm(distanceM(a, b))} · ${formatDuration(t)} at ${CRUISE_KT} kt · ${formatDuration(t / config.warp)} on screen at ${config.warp}×`;
    }
    routeEl.textContent = text;
    routeEl.dataset.ok = String(ok);
    launch.disabled = !ok;
  }

  /** Put an airport in a box (as its full name) and make it the choice. */
  function setAirport(which: 'from' | 'to', code: string): void {
    const a = airportByIcao(o.airports, code);
    inputs[which].value = a ? a.label : code;
    inputs[which].dataset.bad = String(!a);
    resolved[which] = a !== null;
    if (a) config[which] = a.icao;
  }

  for (const which of ['from', 'to'] as const) {
    const input = inputs[which];
    // While typing, a match makes it the choice without rewriting the box.
    input.addEventListener('input', () => {
      const hit = findAirport(o.airports, input.value);
      resolved[which] = hit !== null;
      input.dataset.bad = String(hit === null && input.value.trim() !== '');
      if (hit) config[which] = hit.icao;
      showRoute();
      changed();
    });
    // On leaving the box (or choosing from the list), the box shows the airport's full name.
    input.addEventListener('change', () => {
      const hit = findAirport(o.airports, input.value);
      if (hit) setAirport(which, hit.icao);
      showRoute();
      changed();
    });
  }

  q('[data-act="swap"]').addEventListener('click', () => {
    const from = config.from;
    const to = config.to;
    const wasFrom = resolved.from;
    const wasTo = resolved.to;
    setAirport('from', to);
    setAirport('to', from);
    resolved.from = wasTo;
    resolved.to = wasFrom;
    showRoute();
    changed();
  });

  // ── Aircraft, formation, spacing ─────────────────────────────────────────────────────────────────────────────────
  leadSelect.addEventListener('change', () => {
    config.lead = leadSelect.value;
    changed();
  });

  segmented(
    q('[data-k="formation"]'),
    FORMATIONS.map(f => ({ value: f.id, label: f.label })),
    () => config.formation,
    v => {
      config.formation = v;
      showEscorts();
      changed();
    },
    true,
  );

  spacing.value = String(config.spacing);
  spacing.addEventListener('input', () => {
    config.spacing = Number(spacing.value);
    changed();
  });

  // ── Escorts ─────────────────────────────────────────────────────────────────────────────────────────────
  // One block for each place a formation can have; a formation shows as many as it has places for.
  const escortModels: HTMLSelectElement[] = [];
  const blocks: { block: HTMLFieldSetElement; legend: HTMLElement }[] = [];
  for (let i = 0; i < MAX_ESCORTS; i++) {
    const block = document.createElement('fieldset');
    block.className = 'ms-escort';
    block.innerHTML = `
      <legend>Escort ${i + 1}</legend>
      <label class="ms-field"><span>Model</span><select data-k="model"></select></label>
      <label class="ms-field"><span>Paint</span><select data-k="paint"></select></label>
      <div class="ms-group"><span class="ms-label">Height</span><div class="ms-seg" data-k="stack"></div></div>`;
    q('.ms-escorts').append(block);
    const model = block.querySelector<HTMLSelectElement>('[data-k="model"]')!;
    const paint = block.querySelector<HTMLSelectElement>('[data-k="paint"]')!;
    fill(paint, PAINTS.map(p => ({ value: p.id, label: p.label })), config.escorts[i].paint);
    model.addEventListener('change', () => {
      config.escorts[i].model = model.value;
      changed();
    });
    paint.addEventListener('change', () => {
      config.escorts[i].paint = paint.value as PaintId;
      changed();
    });
    segmented(block.querySelector<HTMLElement>('[data-k="stack"]')!, STACKS, () => config.escorts[i].stack, v => {
      config.escorts[i].stack = v;
      changed();
    });
    escortModels.push(model);
    blocks.push({ block, legend: block.querySelector<HTMLElement>('legend')! });
  }

  /** Show a block for each escort the formation flies, named for the place it takes ("Escort 1 · Front"). */
  function showEscorts(): void {
    const names = slotNames(config.formation);
    const n = escortCount(config.formation);
    blocks.forEach(({ block, legend }, i) => {
      block.hidden = i >= n;
      legend.textContent = names[i] ? `Escort ${i + 1} \u00b7 ${names[i]}` : `Escort ${i + 1}`;
    });
    countNote.textContent = `${n + 1} aircraft: the lead and ${n} escort${n === 1 ? '' : 's'}`;
  }
  showEscorts();

  // ── Time ───────────────────────────────────────────────────────────────────────────────────────────────────────
  segmented(q('[data-k="warp"]'), WARPS.map(w => ({ value: w, label: `${w}×` })), () => config.warp, v => {
    config.warp = v;
    showRoute();
    changed();
  });

  // ── Footer ───────────────────────────────────────────────────────────────────────────────────────────────────────
  launch.addEventListener('click', () => o.onLaunch(cloneConfig(config)));
  pause.addEventListener('click', () => {
    paused = !paused;
    pause.textContent = paused ? 'Resume' : 'Pause';
    o.onPause(paused);
  });
  restart.addEventListener('click', () => {
    paused = false;
    o.onRestart();
  });
  q('[data-act="end"]').addEventListener('click', () => o.onEnd());

  // ── Opening and closing ──────────────────────────────────────────────────────────────────────────────────────────
  const isOpen = () => !root.hidden;
  const show = (on: boolean) => {
    root.hidden = !on;
    button.setAttribute('aria-expanded', String(on));
  };
  button.addEventListener('click', () => show(!isOpen()));
  q('[data-act="close"]').addEventListener('click', () => show(false));
  // The keys of the map (1, 2 and 3 change the look, the arrows turn the 3D view) are not for the card's controls.
  root.addEventListener('keydown', e => {
    if (e.key !== 'Escape') e.stopPropagation();
  });

  setAirport('from', config.from);
  setAirport('to', config.to);
  showRoute();

  return {
    setModels(leads, escorts) {
      fill(leadSelect, leads.map(c => ({ value: c.id, label: c.label })), config.lead);
      config.lead = pickChoice(leads, config.lead)?.id ?? '';
      escortModels.forEach((select, i) => {
        fill(select, escorts.map(c => ({ value: c.id, label: c.label })), config.escorts[i].model);
        config.escorts[i].model = pickChoice(escorts, config.escorts[i].model)?.id ?? '';
      });
      changed();
    },

    setMode(mode) {
      root.dataset.mode = mode;
      if (mode === 'idle') {
        paused = false;
        pause.textContent = 'Pause';
        pause.hidden = false;
        restart.hidden = true;
      }
      showRoute();
    },

    setStatus(s) {
      q('[data-k="title"]').textContent = s.route;
      q('[data-k="fill"]').style.width = `${(s.progress * 100).toFixed(1)}%`;
      q('.ms-bar').setAttribute('aria-valuenow', String(Math.round(s.progress * 100)));
      q('[data-k="stats"]').textContent = s.arrived
        ? 'Arrived'
        : `${formatKm(s.remainingM)} to go · ${formatDuration(s.etaS)} left${s.paused ? ' · paused' : ''}`;
      paused = s.paused;
      pause.textContent = paused ? 'Resume' : 'Pause';
      pause.hidden = s.arrived;
      restart.hidden = !s.arrived;
    },

    setMessage(text) {
      message.textContent = text ?? '';
    },

    open: () => show(true),
    close: () => show(false),
    isOpen,
  };
}
