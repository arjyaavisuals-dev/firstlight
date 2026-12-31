// The black loading screen with its sound switch, and the voice lines for the views.
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { FilterId } from './filters/registry';

const SOUND_KEY = 'gev-sound';
/** The line spoken when a filter is picked. Add a file here for each new voice line. */
const LINES: Partial<Record<FilterId, string>> = {
  thermal: '/audio/Switching-to-forward-looking-infrared.-Thermal-p.mp3',
};
/** The Enter button opens after this long even if the map has not finished loading, ms. */
const MAX_WAIT_MS = 8000;

let soundOn = true;
try {
  soundOn = localStorage.getItem(SOUND_KEY) !== 'off';
} catch {
  /* storage is blocked: sound stays on */
}
const player = new Audio();

/** Whether the opening screen's sound switch is on. */
export const soundEnabled = (): boolean => soundOn;

/** Speaks the filter's line whenever a filter is picked; a new pick cuts off the old line. */
export function addVoice(filters: { set(id: FilterId): void }): void {
  const set = filters.set;
  filters.set = id => {
    set(id);
    player.pause();
    const line = LINES[id];
    if (!line || !soundOn) return;
    player.src = line;
    void player.play().catch(() => {});
  };
}

const CSS = `
#loader { position: fixed; inset: 0; z-index: 1000; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; padding: 24px; background: #000; color: #e8eaed; font-family: 'JetBrains Mono', ui-monospace, monospace; text-align: center; transition: opacity 0.6s; }
#loader.done { opacity: 0; pointer-events: none; }
#loader img { width: 120px; height: 92px; object-fit: contain; filter: drop-shadow(0 0 18px rgba(0, 246, 255, 0.5)); }
#loader h1 { margin: 0; font-size: clamp(22px, 6vw, 40px); font-weight: 600; letter-spacing: 0.25em; }
#loader h1 em { font-style: normal; color: #00d4ff; }
#loader button { font: 600 12px/1 'JetBrains Mono', ui-monospace, monospace; letter-spacing: 0.22em; text-transform: uppercase; color: #bff3ff; background: transparent; border: 1px solid rgba(0, 212, 255, 0.45); border-radius: 999px; padding: 13px 24px; cursor: pointer; }
#loader button:disabled { opacity: 0.4; cursor: wait; }
#loader .sound { display: flex; align-items: center; gap: 12px; border: 0; }
#loader .track { position: relative; width: 38px; height: 20px; border-radius: 999px; background: #222; }
#loader .track::after { content: ''; position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; background: #888; transition: transform 0.2s; }
#loader [aria-checked='true'] .track { background: #06424f; }
#loader [aria-checked='true'] .track::after { transform: translateX(18px); background: #00d4ff; }
`;

export function addLoadingScreen(map: MapLibreMap): void {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const screen = document.createElement('div');
  screen.id = 'loader';
  screen.setAttribute('role', 'dialog');
  screen.setAttribute('aria-label', "God's Eye View");
  screen.innerHTML = `
    <img src="/assets/aegis-logo.svg" alt="" />
    <h1>GOD'S EYE <em>VIEW</em></h1>
    <button type="button" class="sound" role="switch"><span class="track"></span><span class="label"></span></button>
    <button type="button" class="enter" disabled>Loading</button>`;
  document.body.append(screen);

  const sound = screen.querySelector<HTMLButtonElement>('.sound')!;
  const enter = screen.querySelector<HTMLButtonElement>('.enter')!;
  const show = () => {
    sound.setAttribute('aria-checked', String(soundOn));
    sound.querySelector('.label')!.textContent = soundOn ? 'Sound on' : 'Sound off';
  };
  show();
  sound.addEventListener('click', () => {
    soundOn = !soundOn;
    if (!soundOn) player.pause();
    try {
      localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off');
    } catch {
      /* not remembered */
    }
    show();
  });

  const ready = () => {
    enter.disabled = false;
    enter.textContent = 'Enter';
  };
  map.once('load', ready);
  window.setTimeout(ready, MAX_WAIT_MS);
  enter.addEventListener('click', () => {
    screen.classList.add('done');
    window.dispatchEvent(new Event('entered'));
    window.setTimeout(() => screen.remove(), 700);
  });
}
