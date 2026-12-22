// The temperature scale, docked on the right while the Temperature layer is on.
// It draws and owns its own markup; temperature.ts tells it what is happening.
import './temperature-switch.css';
import { BANDS, formatValue, gradient, percentAt, ticks, type Unit } from './temperature-scale';

export type SignalState = 'load' | 'ok' | 'fail';

export interface Legend {
  show(): void;
  hide(): void;
  setState(state: SignalState): void;
  /** Which model run the field is from; null when that is not known. */
  setRun(run: { run: string; valid: string } | null): void;
}

const SIGNAL: Record<SignalState, string> = { load: 'Acquiring', ok: 'Live', fail: 'No signal' };

const two = (n: number) => String(n).padStart(2, '0');

function utc(iso: string): Date | null {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t) : null;
}

export function createLegend(options: {
  opacity: number;
  unit: Unit;
  /** Whether the isotherms are switched on. */
  contours: boolean;
  onOpacity(value: number): void;
  onUnit(unit: Unit): void;
  onContours(enabled: boolean): void;
}): Legend {
  const el = document.createElement('aside');
  el.id = 'thermo';
  el.hidden = true;
  el.setAttribute('aria-label', 'Air temperature scale');
  el.innerHTML = `
    <div class="thermo-in">
      <header>
        <div>
          <h2>Air temperature</h2>
          <p>2 m above ground</p>
        </div>
        <div class="thermo-units" role="group" aria-label="Temperature unit">
          <button type="button" data-unit="C" aria-label="Celsius">°C</button>
          <button type="button" data-unit="F" aria-label="Fahrenheit">°F</button>
        </div>
      </header>
      <div class="thermo-scale">
        <ol class="thermo-ruler" aria-hidden="true"></ol>
        <div class="thermo-bar" aria-hidden="true"><span class="thermo-fill"></span></div>
        <ul class="thermo-bands"></ul>
        <span class="thermo-datum" aria-hidden="true"></span>
      </div>
      <label class="thermo-opacity">
        <span>Opacity</span>
        <input type="range" min="20" max="100" step="5" />
        <output></output>
      </label>
      <button type="button" class="thermo-switch" data-switch="contours" aria-pressed="true" title="Lines of equal temperature, every 5 °C">
        <span>Isotherms</span><i aria-hidden="true"></i>
      </button>
      <dl class="thermo-meta">
        <dt>Signal</dt>
        <dd class="thermo-state" data-state="load"><i></i><span>${SIGNAL.load}</span></dd>
        <dt>Source</dt>
        <dd>NOAA GFS, 1° grid</dd>
        <dt>Model run</dt>
        <dd data-f="run">--</dd>
        <dt>Valid</dt>
        <dd data-f="valid">--</dd>
      </dl>
    </div>`;
  document.body.append(el);

  const find = <T extends Element>(selector: string): T => el.querySelector<T>(selector)!;
  const ruler = find<HTMLOListElement>('.thermo-ruler');
  const bands = find<HTMLUListElement>('.thermo-bands');
  const fill = find<HTMLElement>('.thermo-fill');
  const datum = find<HTMLElement>('.thermo-datum');
  const range = find<HTMLInputElement>('input[type="range"]');
  const output = find<HTMLOutputElement>('output');
  const contoursSwitch = find<HTMLButtonElement>('[data-switch="contours"]');
  const signal = find<HTMLElement>('.thermo-state');
  const signalText = find<HTMLElement>('.thermo-state span');
  const runField = find<HTMLElement>('[data-f="run"]');
  const validField = find<HTMLElement>('[data-f="valid"]');
  const unitButtons = Array.from(el.querySelectorAll<HTMLButtonElement>('.thermo-units button'));

  // The bar, the freezing datum and the named bands never change.
  fill.style.background = gradient();
  datum.style.top = `${percentAt(0)}%`;
  bands.replaceChildren(
    ...BANDS.map(({ c, name }) => {
      const li = document.createElement('li');
      li.style.top = `${percentAt(c)}%`;
      if (c === 0) li.className = 'datum';
      const label = document.createElement('span');
      label.textContent = name;
      li.append(label);
      return li;
    }),
  );

  function drawRuler(unit: Unit): void {
    ruler.replaceChildren(
      ...ticks(unit).map(tick => {
        const li = document.createElement('li');
        li.style.top = `${tick.percent.toFixed(3)}%`;
        if (tick.major) {
          li.className = 'major';
          const label = document.createElement('span');
          label.textContent = formatValue(tick.value);
          li.append(label);
        }
        return li;
      }),
    );
    for (const button of unitButtons) button.setAttribute('aria-pressed', String(button.dataset.unit === unit));
  }

  function paintRange(): void {
    const value = Number(range.value);
    range.style.setProperty('--fill', `${((value - 20) / 80) * 100}%`);
    output.textContent = `${value}%`;
  }

  drawRuler(options.unit);
  range.value = String(Math.round(options.opacity * 100));
  paintRange();
  contoursSwitch.setAttribute('aria-pressed', String(options.contours));

  for (const button of unitButtons) {
    button.addEventListener('click', () => {
      const unit: Unit = button.dataset.unit === 'F' ? 'F' : 'C';
      drawRuler(unit);
      options.onUnit(unit);
    });
  }
  range.addEventListener('input', () => {
    paintRange();
    options.onOpacity(Number(range.value) / 100);
  });
  contoursSwitch.addEventListener('click', () => {
    const enabled = contoursSwitch.getAttribute('aria-pressed') !== 'true';
    contoursSwitch.setAttribute('aria-pressed', String(enabled));
    options.onContours(enabled);
  });

  return {
    show() {
      el.hidden = false;
    },
    hide() {
      el.hidden = true;
    },
    setState(state) {
      signal.dataset.state = state;
      signalText.textContent = SIGNAL[state];
    },
    setRun(info) {
      const run = info ? utc(info.run) : null;
      const valid = info ? utc(info.valid) : null;
      const day = run?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
      runField.textContent = run ? `${two(run.getUTCHours())}Z, ${day}` : '--';
      validField.textContent = valid ? `${two(valid.getUTCHours())}:${two(valid.getUTCMinutes())} UTC` : '--';
    },
  };
}
