// The microphone button in the control bar: opens the chosen AI voice service, and moves the
// spectrum with the sound of whoever is talking.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './voice.css';
import { mapActions, toolList, type ActionHost } from './actions';
import { bandLevels, openAudio, type AudioKit } from './audio';
import { chosenProvider, connect, hasKeys, PROVIDERS, type Session } from './providers';

const COLS = 16;
const ROWS = 9;
/** The spectrum at rest. */
const STANDBY = [3, 2, 4, 6, 3, 2, 3, 4, 6, 4, 3, 4, 6, 4, 3, 2];

export function mountVoice(map: MapLibreMap, host: ActionHost): void {
  const dock = document.getElementById('hudDock');
  const mic = document.getElementById('micToggle') as HTMLButtonElement | null;
  const badge = document.getElementById('stateBadge');
  const statusText = document.getElementById('voiceStatusText');
  const grid = document.getElementById('spectrumGrid');
  const readout = document.getElementById('costReadout');
  if (!dock || !mic || !badge || !statusText || !grid) return;

  const columns = Array.from({ length: COLS }, () => {
    const col = document.createElement('div');
    col.className = 'spectrum-col';
    const segments = Array.from({ length: ROWS }, () => {
      const seg = document.createElement('div');
      seg.className = 'led-segment';
      col.append(seg);
      return seg;
    });
    grid.append(col);
    return segments;
  });
  const draw = (heights: number[], live: boolean) => {
    columns.forEach((col, c) => {
      const level = Math.max(1, Math.min(ROWS, Math.round(heights[c]!)));
      col.forEach((seg, r) => {
        seg.classList.toggle('lit', r < level);
        seg.classList.toggle('peak', live && level > 1 && r === level - 1);
      });
    });
  };
  draw(STANDBY, false);

  const caption = document.createElement('div');
  caption.id = 'voice-caption';
  caption.setAttribute('aria-live', 'polite');
  caption.hidden = true;
  document.body.append(caption);
  let captionTimer = 0;
  const say = (who: string, words: string, ms = 9000) => {
    const label = document.createElement('b');
    label.textContent = who;
    // The end of a long answer is the part being spoken.
    caption.replaceChildren(label, ` ${words.length > 240 ? `…${words.slice(-240)}` : words}`);
    caption.hidden = false;
    window.clearTimeout(captionTimer);
    captionTimer = window.setTimeout(() => (caption.hidden = true), ms);
  };

  const run = mapActions(map, host);
  let active = false;
  /** Counts switch-ons, so that a slow connection from an earlier one is thrown away. */
  let generation = 0;
  let audio: AudioKit | null = null;
  let session: Session | null = null;
  let frame = 0;

  function animate(): void {
    const heights = Array<number>(COLS).fill(1);
    const floors = [[] as number[], [] as number[]];
    let spectrum: Uint8Array<ArrayBuffer> | null = null;
    const step = () => {
      if (!audio) return;
      const binHz = audio.context.sampleRate / audio.heard.fftSize;
      spectrum ??= new Uint8Array(audio.heard.frequencyBinCount);
      const [you, ai] = [audio.heard, audio.spoken].map((node, i) => {
        node.getByteFrequencyData(spectrum!);
        return bandLevels(spectrum!, binHz, COLS, floors[i]!);
      });
      for (let c = 0; c < COLS; c++) {
        const target = 1 + Math.max(you![c]!, ai![c]!) * (ROWS - 1);
        // Up at once, down gently, like a level meter.
        heights[c] = heights[c]! + (target - heights[c]!) * (target > heights[c]! ? 0.7 : 0.18);
      }
      draw(heights, true);
      frame = requestAnimationFrame(step);
    };
    step();
  }

  function show(on: boolean): void {
    dock!.classList.toggle('active', on);
    mic!.setAttribute('aria-pressed', String(on));
    badge!.textContent = on ? 'ON' : 'OFF';
    statusText!.textContent = on ? 'CONNECTING' : 'VOICE STANDBY';
    if (readout) readout.textContent = PROVIDERS[chosenProvider()].name.toUpperCase();
  }

  function stop(): void {
    active = false;
    generation++;
    session?.close();
    session = null;
    cancelAnimationFrame(frame);
    audio?.close();
    audio = null;
    draw(STANDBY, false);
    show(false);
  }

  async function start(): Promise<void> {
    active = true;
    const mine = ++generation;
    const current = () => mine === generation;
    show(true);
    try {
      const opened = await openAudio();
      if (!current()) return opened.close();
      audio = opened;
      animate();
      const id = chosenProvider();
      if (!hasKeys(id)) {
        statusText!.textContent = 'MIC ON // NO AI KEY';
        say('Voice', `Add your ${PROVIDERS[id].name} key in Settings (the gear button) to talk to the AI.`, 15000);
        return;
      }
      const opened2 = await connect[id]({
        audio: opened,
        // Cloudflare's usual model reads text only.
        tools: toolList(host, id !== 'cloudflare'),
        run: async (name, args) => (current() ? run(name, args) : { error: 'Voice was switched off' }),
        status: s => current() && (statusText!.textContent = s.toUpperCase()),
        caption: (who, words) => current() && say(who === 'you' ? 'You' : 'AI', words),
        fail: message => {
          if (!current()) return;
          stop();
          say('Voice', message, 15000);
        },
      });
      if (!current()) return opened2.close();
      session = opened2;
    } catch (error) {
      console.warn('[voice]', error);
      if (!current()) return;
      stop();
      const denied = error instanceof DOMException && error.name === 'NotAllowedError';
      say('Voice', denied ? 'Microphone access was blocked. Allow it for this site and try again.' : error instanceof Error ? error.message : String(error), 15000);
    }
  }

  if (readout) readout.textContent = PROVIDERS[chosenProvider()].name.toUpperCase();
  mic.addEventListener('click', () => (active ? stop() : void start()));
}
