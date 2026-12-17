// The Rain layer's time strip: the last two hours of radar, with play, a
// timeline and the colour key. It draws and owns its own markup; rain.ts tells
// it what is happening.
import { RAIN_SCALE, SNOW_SCALE, type Step } from './rain-scale';

export type View = {
  /** Null until the first frames arrive. */
  times: number[] | null;
  at: number;
  /** "Live", or how long ago the frame on screen was. */
  age: string;
  loaded: ReadonlySet<number>;
  playing: boolean;
  /** RainViewer refused a tile: the loop is paused for a minute. */
  busy: boolean;
  unavailable: boolean;
  /** At the middle of the map; undefined until it has been read. */
  centre: Step | null | undefined;
};

export type Settings = { opacity: number; snow: boolean; rate: number; open: boolean };

export interface Panel {
  show(): void;
  hide(): void;
  render(view: View): void;
  sync(settings: Settings): void;
}

export interface Actions {
  toggle(): void;
  step(direction: 1 | -1): void;
  seek(time: number): void;
  live(): void;
  nextRate(): void;
  change(patch: Partial<Settings>): void;
}

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

const svg = (body: string) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${body}</svg>`;
const PLAY = svg('<path d="M8 5l11 7-11 7z"/>');
const PAUSE = svg('<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>');
const BACK = svg('<path d="M6 5h2v14H6zM19 5v14L9 12z"/>');
const NEXT = svg('<path d="M16 5h2v14h-2zM5 5l10 7-10 7z"/>');

const key = (label: string, steps: Step[]) => `
  <div class="rain-key">
    <span>${label}</span>
    <ol>${steps.map(s => `<li style="background:${s.color}" title="${s.name}, about ${s.dbz} dBZ"></li>`).join('')}</ol>
  </div>`;

export function createPanel(actions: Actions): Panel {
  const el = document.createElement('section');
  el.id = 'rain-panel';
  el.hidden = true;
  el.setAttribute('aria-label', 'Rain radar, last two hours');
  el.innerHTML = `
    <div class="rain-in">
      <header>
        <h2>Rain radar</h2>
        <p class="rain-time"><time>--:--</time> <span></span></p>
        <button type="button" class="rain-fold" aria-label="Rain options"></button>
      </header>
      <p class="rain-centre"></p>
      <div class="rain-transport">
        <button type="button" data-a="back" aria-label="Back ten minutes">${BACK}</button>
        <button type="button" data-a="play">${PLAY}</button>
        <button type="button" data-a="next" aria-label="Forward ten minutes">${NEXT}</button>
        <div class="rain-track">
          <ol aria-hidden="true"></ol>
          <input type="range" aria-label="Rain time" step="60000" disabled />
        </div>
        <button type="button" data-a="live">Live</button>
      </div>
      <div class="rain-options">
        ${key('Rain', RAIN_SCALE)}
        ${key('Snow', SNOW_SCALE)}
        <div class="rain-settings">
          <label>Opacity <input type="range" data-a="opacity" min="20" max="100" step="5" /></label>
          <label><input type="checkbox" data-a="snow" /> Snow in blue</label>
          <button type="button" data-a="rate" title="Radar minutes played each second"></button>
        </div>
      </div>
    </div>`;
  document.body.append(el);

  const find = <T extends Element>(selector: string): T => el.querySelector<T>(selector)!;
  const time = find<HTMLTimeElement>('time');
  const age = find<HTMLElement>('.rain-time span');
  const centre = find<HTMLElement>('.rain-centre');
  const fold = find<HTMLButtonElement>('.rain-fold');
  const back = find<HTMLButtonElement>('[data-a="back"]');
  const play = find<HTMLButtonElement>('[data-a="play"]');
  const next = find<HTMLButtonElement>('[data-a="next"]');
  const live = find<HTMLButtonElement>('[data-a="live"]');
  const rate = find<HTMLButtonElement>('[data-a="rate"]');
  const scrub = find<HTMLInputElement>('.rain-track input');
  const marks = find<HTMLOListElement>('.rain-track ol');
  const opacity = find<HTMLInputElement>('[data-a="opacity"]');
  const snow = find<HTMLInputElement>('[data-a="snow"]');
  const snowKey = el.querySelectorAll<HTMLElement>('.rain-key')[1]!;
  let open = false;
  let drawnTimes: number[] | null = null;
  let drawnPlaying = false;

  back.addEventListener('click', () => actions.step(-1));
  next.addEventListener('click', () => actions.step(1));
  play.addEventListener('click', () => actions.toggle());
  live.addEventListener('click', () => actions.live());
  rate.addEventListener('click', () => actions.nextRate());
  fold.addEventListener('click', () => actions.change({ open: !open }));
  scrub.addEventListener('input', () => actions.seek(Number(scrub.value)));
  opacity.addEventListener('input', () => actions.change({ opacity: Number(opacity.value) / 100 }));
  snow.addEventListener('change', () => actions.change({ snow: snow.checked }));

  return {
    show() {
      el.hidden = false;
    },
    hide() {
      el.hidden = true;
    },
    sync(settings) {
      open = settings.open;
      el.dataset.open = String(open);
      fold.textContent = open ? '−' : '+';
      fold.setAttribute('aria-expanded', String(open));
      opacity.value = String(Math.round(settings.opacity * 100));
      snow.checked = settings.snow;
      snowKey.hidden = !settings.snow;
      rate.textContent = `${settings.rate} min/s`;
    },
    render(view) {
      const { times } = view;
      if (times !== drawnTimes) {
        drawnTimes = times;
        const first = times?.[0] ?? 0;
        const last = times?.at(-1) ?? 0;
        scrub.min = String(first);
        scrub.max = String(last);
        marks.replaceChildren(
          ...(times ?? []).map(t => {
            const li = document.createElement('li');
            li.style.left = `${last > first ? ((t - first) / (last - first)) * 100 : 0}%`;
            return li;
          }),
        );
      }
      times?.forEach((t, i) => marks.children[i]?.classList.toggle('in', view.loaded.has(t)));
      scrub.disabled = !times || view.busy;
      if (times) {
        scrub.value = String(view.at);
        scrub.setAttribute('aria-valuetext', `${clock(view.at)}, ${view.age}`);
      }
      time.textContent = times ? clock(view.at) : '--:--';
      age.textContent = !times
        ? view.unavailable ? 'Radar unavailable, retrying' : 'Loading radar'
        : view.busy ? 'Loop back in 1 min' : view.age;
      el.dataset.live = String(view.age === 'Live');

      back.disabled = !times || view.busy || view.at <= (times[0] ?? 0);
      next.disabled = !times || view.busy || view.at >= (times.at(-1) ?? 0);
      play.disabled = view.busy || (times?.length ?? 0) < 2;
      live.disabled = !times || view.age === 'Live';
      if (view.playing !== drawnPlaying) {
        drawnPlaying = view.playing;
        play.innerHTML = view.playing ? PAUSE : PLAY;
      }
      play.setAttribute('aria-label', view.playing ? 'Pause' : 'Play the last two hours');

      const reading = view.centre;
      centre.textContent = reading === undefined ? '' : reading ? `Map centre: ${reading.name.toLowerCase()}, about ${reading.dbz} dBZ` : 'Map centre: no rain on radar';
      centre.style.setProperty('--c', reading?.color ?? 'transparent');
    },
  };
}
