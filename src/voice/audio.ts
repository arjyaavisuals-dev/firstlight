// Microphone and speaker for the voice assistant, and the numbers that move the spectrum bars.

/** Samples at any rate, brought down to `to` Hz by averaging each stretch. */
export function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (from <= to) return input;
  const step = from / to;
  const out = new Float32Array(Math.floor(input.length / step));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(input.length, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j]!;
    out[i] = sum / (end - start);
  }
  return out;
}

export function toPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = Math.max(-1, Math.min(1, input[i]!)) * 0x7fff;
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export const fromBase64 = (data: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(data), c => c.charCodeAt(0));

/** A mono 16-bit WAV file. */
export function wav(samples: Int16Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(out.buffer);
  const word = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF');
  view.setUint32(4, out.length - 8, true);
  word(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, s, true));
  return out;
}

/** The voice runs from about 80 Hz to 7 kHz; the bars split that evenly by ear (logarithmically). */
const LOW_HZ = 80;
const HIGH_HZ = 7000;

/**
 * Loudness 0..1 in each of `count` voice bands, from an analyser's spectrum (0..255 per bin).
 * `floor` is the room's own noise per band, learnt as it goes, so a quiet room shows nothing.
 */
export function bandLevels(spectrum: Uint8Array, binHz: number, count: number, floor: number[]): number[] {
  const levels: number[] = [];
  for (let b = 0; b < count; b++) {
    const lo = Math.max(1, Math.floor((LOW_HZ * (HIGH_HZ / LOW_HZ) ** (b / count)) / binHz));
    const hi = Math.min(spectrum.length, Math.max(lo + 1, Math.ceil((LOW_HZ * (HIGH_HZ / LOW_HZ) ** ((b + 1) / count)) / binHz)));
    let peak = 0;
    for (let i = lo; i < hi; i++) peak = Math.max(peak, spectrum[i]!);
    const value = peak / 255;
    // Falls at once to a quieter room, rises only slowly, so speech does not become the floor.
    const noise = floor[b] ?? value;
    floor[b] = value < noise ? value : noise + (value - noise) * 0.002;
    levels.push(Math.max(0, Math.min(1, (value - floor[b]! - 0.04) / Math.max(0.2, 0.75 - floor[b]!))));
  }
  return levels;
}

const WORKLET = `registerProcessor('mic-tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.chunk = new Float32Array(2048); this.n = 0; }
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.chunk[this.n++] = ch[i];
      if (this.n === this.chunk.length) { this.port.postMessage(this.chunk.slice()); this.n = 0; }
    }
    return true;
  }
});`;

export type AudioKit = Awaited<ReturnType<typeof openAudio>>;

/** Opens the microphone. Call from a tap or click, or the browser keeps the sound off. */
export async function openAudio() {
  const context = new AudioContext();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    await context.resume();
  } catch (error) {
    void context.close();
    throw error;
  }
  const analyser = () => {
    const node = context.createAnalyser();
    node.fftSize = 2048;
    node.smoothingTimeConstant = 0.5;
    return node;
  };
  const mic = context.createMediaStreamSource(stream);
  const heard = analyser();
  mic.connect(heard);
  /** What the assistant says goes through here, to the speaker and to the bars. */
  const spoken = analyser();
  const speaker = context.createGain();
  speaker.connect(context.destination);
  speaker.connect(spoken);

  const playing = new Set<AudioBufferSourceNode>();
  let until = 0;
  const play = (buffer: AudioBuffer) => {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(speaker);
    until = Math.max(until, context.currentTime + 0.03);
    source.start(until);
    until += buffer.duration;
    playing.add(source);
    source.onended = () => playing.delete(source);
  };

  let tap: AudioWorkletNode | null = null;

  return {
    context,
    stream,
    heard,
    spoken,
    /** Microphone sound, as 16 kHz samples, a few times a second. */
    async listen(send: (samples: Float32Array) => void): Promise<void> {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      try {
        await context.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      if (context.state === 'closed') return;
      tap = new AudioWorkletNode(context, 'mic-tap', { numberOfOutputs: 0 });
      tap.port.onmessage = e => send(downsample(e.data as Float32Array, context.sampleRate, 16000));
      mic.connect(tap);
    },
    /** Raw 16-bit speech at `rate`, queued after what is already playing. */
    playPcm(bytes: Uint8Array<ArrayBuffer>, rate: number): void {
      const samples = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
      if (!samples.length) return;
      const buffer = context.createBuffer(1, samples.length, rate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) channel[i] = samples[i]! / 0x8000;
      play(buffer);
    },
    async playFile(bytes: ArrayBuffer): Promise<void> {
      play(await context.decodeAudioData(bytes));
    },
    /** Lets a remote stream (OpenAI's) move the bars; the page's own audio element plays it. */
    watch(remote: MediaStream): void {
      context.createMediaStreamSource(remote).connect(spoken);
    },
    speaking: () => playing.size > 0,
    hush(): void {
      for (const source of playing) source.stop();
      playing.clear();
      until = 0;
    },
    close(): void {
      this.hush();
      if (tap) tap.port.onmessage = null;
      for (const track of stream.getTracks()) track.stop();
      if (context.state !== 'closed') void context.close();
    },
  };
}
