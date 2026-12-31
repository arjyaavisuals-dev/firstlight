// A looping city ambience, heard while the map is zoomed in on one of the cities of CITIES. It
// follows the sound switch on the opening screen (src/loading.ts).
// The recording is "CITY AMBIENCE for CLEAN LOOP" by ListenTonyBoy (freesound.org/s/325506, CC0).
import type { Map as MapLibreMap } from 'maplibre-gl';
import { CITIES } from './city-3d-cities';
import { soundEnabled } from './loading';
import { plane3DIsFlat } from './plane-3d';

const FILE = '/audio/city-ambience.mp3';
const MIN_ZOOM = 12;
/** How far from a city's centre it is still heard, km. */
const RADIUS_KM = 20;
const VOLUME = 0.35;
/** Seconds of the recording's end blended into its start, so the repeat has no join. */
const BLEND = 1.5;

function inCity(lng: number, lat: number): boolean {
  const shrink = Math.cos((lat * Math.PI) / 180);
  return CITIES.some(([x, y]) => Math.hypot((((lng - x + 540) % 360) - 180) * shrink, lat - y) * 111 < RADIUS_KM);
}

/** A copy that repeats cleanly: the last BLEND seconds fade out over the first ones fading in. */
function seamless(ctx: AudioContext, source: AudioBuffer): AudioBuffer {
  const blend = Math.floor(BLEND * source.sampleRate);
  const length = source.length - blend;
  const out = ctx.createBuffer(source.numberOfChannels, length, source.sampleRate);
  for (let channel = 0; channel < source.numberOfChannels; channel++) {
    const from = source.getChannelData(channel);
    const to = out.getChannelData(channel);
    to.set(from.subarray(0, length));
    for (let i = 0; i < blend; i++) {
      const t = ((i / blend) * Math.PI) / 2;
      to[i] = from[i] * Math.sin(t) + from[length + i] * Math.cos(t);
    }
  }
  return out;
}

export function addCitySound(map: MapLibreMap): void {
  let ctx: AudioContext | null = null;
  let gain: GainNode | null = null;
  let asked = false;

  async function load(audio: AudioContext, output: GainNode): Promise<void> {
    try {
      const res = await fetch(FILE);
      if (!res.ok) throw new Error(String(res.status));
      const source = audio.createBufferSource();
      source.buffer = seamless(audio, await audio.decodeAudioData(await res.arrayBuffer()));
      source.loop = true;
      source.connect(output);
      source.start();
    } catch (e) {
      console.warn('[city-sound]', e);
      asked = false;
    }
  }

  function update(): void {
    if (!ctx || !gain) return;
    const { lng, lat } = map.getCenter();
    const heard = !plane3DIsFlat() && map.getZoom() >= MIN_ZOOM && inCity(lng, lat);
    // The file is fetched the first time a city is reached.
    if (heard && !asked) {
      asked = true;
      void load(ctx, gain);
    }
    gain.gain.setTargetAtTime(heard ? VOLUME : 0, ctx.currentTime, 0.6);
  }

  // A browser lets sound start only from a click: the Enter button's.
  window.addEventListener('entered', () => {
    if (ctx || !soundEnabled()) return;
    ctx = new AudioContext();
    gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);
    map.on('moveend', update);
    update();
  });
  document.addEventListener('visibilitychange', () => void (document.hidden ? ctx?.suspend() : ctx?.resume()));
}
