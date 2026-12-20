// Weather time: which frame of each product shows, live or at a past time, and the play, step and live
// controls that move it. Ported from Bilawal-gods-eye (src/layers/weather/clock.js and the `moveWorldTime`
// of index.js). The original follows the app's world clock and its timeline; firstlight has neither, so
// `createLocalWorldClock` is a small one of its own with the same contract (live or at a time, play, seek,
// gates and holds), and the weather clock on top of it is the original's.

export const RADAR_MAX_GAP_MS = 30 * 60_000;
export const REGIONAL_INFRARED_MAX_GAP_MS = 30 * 60_000;
export const GLOBAL_INFRARED_MAX_GAP_MS = 3 * 60 * 60_000;
export const LIGHTNING_MAX_GAP_MS = 30 * 60_000;
/** How many of a feed's latest frames say how far apart its frames come. */
const SPACING_FRAMES = 12;
/** A frame holds this many of its feed's frame spacings before it lapses. */
const SPACING_SLACK = 1.5;
/** The longest play waits on a frame before it goes on without it. */
export const PLAY_WAIT_MS = 8_000;
/** Minutes of weather played each second, to start with. */
export const DEFAULT_PLAY_RATE_MS = 20 * 60_000;
export const PLAY_RATES_MS = [10 * 60_000, 20 * 60_000, 40 * 60_000] as const;

/**
 * How far apart a feed's frames come: the median spacing of its latest frames, in ms, or null with fewer
 * than two. Takes UTC times or epoch ms.
 */
export function frameSpacingMs(times: ReadonlyArray<string | number> | null | undefined): number | null {
  const at = [...new Set((times ?? []).map(time => (typeof time === 'number' ? time : Date.parse(time))).filter(Number.isFinite))]
    .sort((a, b) => a - b)
    .slice(-(SPACING_FRAMES + 1));
  if (at.length < 2) return null;
  const gaps = at
    .slice(1)
    .map((time, i) => time - at[i]!)
    .sort((a, b) => a - b);
  const middle = gaps.length >> 1;
  return gaps.length % 2 ? gaps[middle]! : (gaps[middle - 1]! + gaps[middle]!) / 2;
}

/**
 * A product's least time, `leastMs`, held to its feed's own frame spacing: never less than one and a half
 * spacings, so a feed whose frames come an hour apart covers the whole hour between them.
 */
export function atLeastFrameSpacing(leastMs: number, times: ReadonlyArray<string | number>): number {
  const spacing = frameSpacingMs(times);
  return spacing === null ? leastMs : Math.max(leastMs, spacing * SPACING_SLACK);
}

/* ── The world clock ───────────────────────────────────────────────────────────────────────────── */

export type WorldCoverage = { start: number; end: number };
export type WorldState = { live: boolean; timeMs: number; playing: boolean; stepping: boolean; supported: boolean };

export type WorldClock = {
  getState(): WorldState;
  subscribe(listener: (state: WorldState) => void): () => void;
  play(options?: { continuous?: boolean }): void;
  pause(): void;
  seek(ms: number): void;
  goLive(): void;
  coverage(): WorldCoverage | null;
  coverageChanged(): void;
  wallNow(): number;
  register(entry: { id: string; coverage: () => WorldCoverage | null }): () => void;
  hold(id: string): () => void;
  gate(id: string, ms: number | null): void;
  wait(id: string): () => void;
  follows(id: string): boolean;
};

export type LocalWorldClock = WorldClock & { setRate(msPerSecond: number): void; getRate(): number; destroy(): void };

/** Time for the weather layers: live until it is moved, then a time that play carries forward. */
export function createLocalWorldClock({ now = Date.now, rate: initialRate = DEFAULT_PLAY_RATE_MS }: { now?: () => number; rate?: number } = {}): LocalWorldClock {
  let live = true;
  let timeMs = now();
  let playing = false;
  let rate = initialRate;
  let last = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<(state: WorldState) => void>();
  const covers = new Map<string, () => WorldCoverage | null>();
  const gates = new Map<string, number>();
  const waits = new Map<string, number>();

  const state = (): WorldState => ({ live, timeMs: live ? now() : timeMs, playing, stepping: false, supported: true });
  const emit = () => {
    const current = state();
    for (const listener of [...listeners]) listener(current);
  };
  const coverage = (): WorldCoverage | null => {
    let start = Infinity;
    let end = -Infinity;
    for (const read of covers.values()) {
      const span = read();
      if (span) {
        start = Math.min(start, span.start);
        end = Math.max(end, span.end);
      }
    }
    return Number.isFinite(start) ? { start, end } : null;
  };
  const stopTimer = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  function goLive() {
    live = true;
    timeMs = now();
    playing = false;
    stopTimer();
    emit();
  }
  function tick() {
    if (!playing) return;
    const at = now();
    const dt = at - last;
    last = at;
    // A layer is loading the next frame: the world waits for it.
    if (waits.size) return;
    let next = timeMs + (dt * rate) / 1000;
    // And never runs past the next frame a layer has asked it to stop at.
    for (const gate of gates.values()) if (gate >= timeMs && gate < next) next = gate;
    const end = Math.max(coverage()?.end ?? 0, at);
    if (next >= end) {
      goLive();
      return;
    }
    timeMs = next;
    emit();
  }
  return {
    getState: state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    play() {
      if (playing) return;
      playing = true;
      last = now();
      timer = setInterval(tick, 100);
      emit();
    },
    pause() {
      if (!playing) return;
      playing = false;
      stopTimer();
      emit();
    },
    seek(ms) {
      live = false;
      timeMs = ms;
      emit();
    },
    goLive,
    coverage,
    coverageChanged() {},
    wallNow: () => now(),
    register(entry) {
      covers.set(entry.id, entry.coverage);
      return () => void covers.delete(entry.id);
    },
    hold: () => () => {},
    gate(id, ms) {
      if (ms === null) gates.delete(id);
      else gates.set(id, ms);
    },
    wait(id) {
      waits.set(id, (waits.get(id) ?? 0) + 1);
      return () => {
        const left = (waits.get(id) ?? 1) - 1;
        if (left <= 0) waits.delete(id);
        else waits.set(id, left);
      };
    },
    follows: () => true,
    setRate(msPerSecond) {
      if (Number.isFinite(msPerSecond) && msPerSecond > 0) rate = msPerSecond;
    },
    getRate: () => rate,
    destroy() {
      stopTimer();
      playing = false;
      listeners.clear();
      covers.clear();
      gates.clear();
      waits.clear();
    },
  };
}

export type MoveRequest = { play?: boolean; latest?: boolean; step?: number };

/**
 * Moves `world` as its timeline does: `play` toggles play at the world clock's rate, from the start of the
 * covered time when live or at its end, unless `canPlay` is false or there is no covered time; `latest` goes
 * live. `step` (-1 or 1) goes to the previous or next of `frames`, the weather frames.
 */
export function moveWorldTime(world: WorldClock | null | undefined, frames: ReadonlyArray<string>, { play, latest, step }: MoveRequest, canPlay: boolean): void {
  if (!world) return;
  if (play === true) {
    const state = world.getState();
    if (state.playing) world.pause();
    else {
      // With no time to show there is no timeline, and nothing to play.
      const covered = canPlay && state.supported ? world.coverage() : null;
      if (covered) {
        // The covered time reaches to now, as the timeline's track does.
        const end = Math.max(covered.end, world.wallNow());
        if (state.live || state.timeMs >= end) world.seek(Math.min(covered.start, state.timeMs));
        world.play({ continuous: true });
      }
    }
  }
  if (latest === true) world.goLive();
  if (step === -1 || step === 1) {
    const at = world.getState().timeMs;
    const times = frames
      .map(time => Date.parse(time))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const to = step < 0 ? [...times].reverse().find(frame => frame < at) : times.find(frame => frame > at);
    if (to === undefined) return;
    world.pause();
    world.seek(to);
  }
}

/* ── The weather clock ─────────────────────────────────────────────────────────────────────────── */

export type ClockProduct = {
  id: string;
  readonly maxGapMs: number;
  getTimes(): ReadonlyArray<string>;
  getShownTime(): string | null | undefined;
  apply(time: string | null, options: { signal: AbortSignal }): Promise<boolean>;
  isSuspended(): boolean;
};

export type ClockState = {
  mode: 'latest' | 'history';
  target: string | null;
  advancing: boolean;
  timeline: string[];
  products: Array<{ id: string; shown: string | null; selected: string | null; suspended: boolean }>;
};

export type WeatherClock = {
  register(product: ClockProduct): () => void;
  getTimeline(): string[];
  selectFor(id: string, time: string): string | null;
  follows(id: string): boolean;
  world: WorldClock;
  refresh(): Promise<boolean>;
  getState(): ClockState;
  subscribe(listener: (state: ClockState) => void): () => void;
  destroy(): void;
};

let clocks = 0;
// How many weather clocks follow each world clock.
const followers = new WeakMap<WorldClock, number>();

/**
 * Transient observed time. Products must honour the signal before installing a frame. Its time is the world
 * clock's: latest while the world is live, history at the world's time otherwise. It never moves the world
 * clock itself; the controls do, and while the world plays it stops at each next frame until that frame
 * loads.
 *
 * `shared` (the default) is a clock several layers share: the last shared clock destroyed leaves the world
 * live. A clock one layer keeps for itself (`shared: false`) leaves the world's time where it is.
 */
export function createWeatherClock({
  world,
  shared = true,
}: {
  world: WorldClock;
  shared?: boolean;
}): WeatherClock {
  type Entry = { product: ClockProduct; controller: AbortController | null };
  const registry = new Map<string, Entry>();
  const listeners = new Set<(state: ClockState) => void>();
  let mode: 'latest' | 'history' = 'latest';
  let target: string | null = null;
  // The world time last applied.
  let seen = 'latest';
  const releases = new Map<string, () => void>();
  let generation = 0;
  let pending: Promise<boolean> | null = null;
  // This clock's name on the world, for its holds and its gate.
  const holdId = `weather:${++clocks}`;
  // While the world plays, the hold on it at the next frame as the one before it loads, and the timer that
  // lets play go on should that frame never come; and whether the move to the next frame waits on it.
  let waiting: (() => void) | null = null;
  let waitTimer: ReturnType<typeof setTimeout> | null = null;
  let deferred = false;
  let destroyed = false;
  let gated: number | null | undefined = null;
  let playedOn = false;

  const stopWaiting = () => {
    const release = waiting;
    waiting = null;
    if (waitTimer !== null) clearTimeout(waitTimer);
    waitTimer = null;
    release?.();
  };
  const startWaiting = () => {
    if (waiting || destroyed || !registry.size) return;
    waiting = world.wait(holdId);
    waitTimer = setTimeout(() => {
      waitTimer = null;
      stopWaiting();
      // The frame that never came gives way to the one play is at.
      if (deferred) void transition();
    }, PLAY_WAIT_MS);
  };
  // Playing on its own, the world waits for frames as they load.
  const worldPlaysOn = (state: WorldState = world.getState()) => state.playing && !state.live && !state.stepping;
  const timesFor = (product: ClockProduct): string[] =>
    [...new Set(product.getTimes())].filter(time => Number.isFinite(Date.parse(time))).sort((a, b) => Date.parse(a) - Date.parse(b));
  const getTimeline = (): string[] =>
    [...new Set([...registry.values()].flatMap(({ product }) => (product.isSuspended() ? [] : timesFor(product))))].sort((a, b) => Date.parse(a) - Date.parse(b));
  function selectFor(id: string, time: string): string | null {
    const product = registry.get(id)?.product;
    if (!product) return null;
    const at = Date.parse(time);
    return (
      [...timesFor(product)].reverse().find(candidate => {
        const age = at - Date.parse(candidate);
        return age >= 0 && age <= product.maxGapMs;
      }) ?? null
    );
  }
  const selectedFor = (product: ClockProduct): string | null => (mode === 'latest' ? (timesFor(product).at(-1) ?? null) : target === null ? null : selectFor(product.id, target));
  const getState = (): ClockState => ({
    mode,
    target,
    // Frames come on one after another as the world plays on through them, so the next is worth loading ahead.
    advancing: worldPlaysOn(),
    timeline: getTimeline(),
    products: [...registry.values()].map(({ product }) => ({
      id: product.id,
      shown: product.getShownTime() ?? null,
      selected: selectedFor(product),
      suspended: Boolean(product.isSuspended()),
    })),
  });
  const notify = () => {
    if (!destroyed) for (const listener of [...listeners]) listener(getState());
  };
  const selections = () => [...registry.values()].map(({ product }) => selectedFor(product)).join();
  let applied: string | null = null;

  function transition(): Promise<boolean> {
    if (destroyed) return Promise.resolve(false);
    const owner = ++generation;
    // A scrub drops what loads and moves on; play goes on as this loads.
    applied = selections();
    deferred = false;
    stopWaiting();
    for (const entry of registry.values()) entry.controller?.abort();
    // Start all products together; a rejection must not skip the settle barrier.
    const tasks = [...registry.values()].map(entry => {
      entry.controller = new AbortController();
      const { signal } = entry.controller;
      const time = selectedFor(entry.product);
      return Promise.resolve().then(() => {
        if (signal.aborted || owner !== generation || destroyed) return false;
        return entry.product.apply(time, { signal });
      });
    });
    const result = Promise.allSettled(tasks).then(() => {
      if (destroyed || owner !== generation) return false;
      stopWaiting();
      pending = null;
      notify();
      // Play held at the next frame for this one goes on to it.
      if (deferred) void transition();
      return true;
    });
    pending = result;
    notify();
    return result;
  }

  // Playing on its own, the world stops at each next frame to load it rather than run past frames between its ticks.
  function gateNext(state: WorldState) {
    const next = worldPlaysOn(state)
      ? (getTimeline()
          .map(time => Date.parse(time))
          .find(time => time > Math.floor(state.timeMs)) ?? null)
      : null;
    if (next === gated) return;
    gated = next;
    world.gate(holdId, next);
  }

  // Follow the world clock. A move (a seek, play going on) applies only when it changes the mode or a product's frame.
  function followWorld(state: WorldState) {
    if (destroyed) return;
    gateNext(state);
    // Play starting or stopping changes whether the next frame loads ahead.
    const playsOn = worldPlaysOn(state);
    const playChanged = playsOn !== playedOn;
    playedOn = playsOn;
    const nextMode = state.live ? 'latest' : 'history';
    const nextTarget = state.live ? null : new Date(Math.floor(state.timeMs)).toISOString();
    const key = nextTarget ?? 'latest';
    if (key === seen) {
      if (playChanged) notify();
      return;
    }
    seen = key;
    const modeChanged = nextMode !== mode;
    mode = nextMode;
    target = nextTarget;
    if (!modeChanged && selections() === applied) {
      // Back at the frame that loads, play need not hold for it.
      if (deferred) {
        deferred = false;
        stopWaiting();
      }
      // Played through, the time moves each frame with nothing new to show: listeners hear of the frames as they change.
      if (!playsOn || playChanged) notify();
      return;
    }
    // Playing on into the next frame while the one before it loads, the world holds here until that one shows.
    if (!modeChanged && pending && playsOn) {
      deferred = true;
      startWaiting();
      notify();
      return;
    }
    void transition();
  }

  const api: WeatherClock = {
    register(product) {
      if (destroyed) return () => {};
      if (registry.has(product.id)) throw new Error(`Duplicate weather product: ${product.id}`);
      const entry: Entry = { product, controller: null };
      registry.set(product.id, entry);
      // The product moves with the world clock, and the span of its frames is time the world clock can show.
      let unhold: (() => void) | null = null;
      let uncover: (() => void) | null = null;
      const release = () => {
        uncover?.();
        unhold?.();
        uncover = unhold = null;
      };
      releases.set(product.id, release);
      unhold = world.hold(product.id);
      if (!destroyed)
        uncover = world.register({
          id: product.id,
          coverage: () => {
            const times = timesFor(product);
            return times.length ? { start: Date.parse(times[0]!), end: Date.parse(times.at(-1)!) } : null;
          },
        });
      if (destroyed) {
        release();
        return () => {};
      }
      void api.refresh();
      return () => {
        if (registry.get(product.id) !== entry) return;
        entry.controller?.abort();
        registry.delete(product.id);
        releases.get(product.id)?.();
        releases.delete(product.id);
        void api.refresh();
      };
    },
    getTimeline,
    selectFor,
    /** Whether layer `id` follows the world clock. */
    follows: id => world.follows(id),
    /** The world clock this clock follows. Time moves there, never through this clock. */
    world,
    refresh() {
      if (destroyed) return Promise.resolve(false);
      // New frames, or products added or dropped, and with them the next.
      world.coverageChanged();
      gated = undefined;
      gateNext(world.getState());
      if (mode === 'history') return transition();
      notify();
      return Promise.resolve(true);
    },
    getState,
    subscribe(listener) {
      if (!destroyed) listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ++generation;
      stopWaiting();
      world.gate(holdId, null);
      unfollowWorld();
      // The last shared weather clock leaves the world live, as a new one expects.
      if (shared) {
        const left = (followers.get(world) ?? 1) - 1;
        followers.set(world, left);
        if (left === 0) world.goLive();
      }
      for (const release of releases.values()) release();
      releases.clear();
      for (const entry of registry.values()) entry.controller?.abort();
      registry.clear();
      listeners.clear();
      pending = null;
    },
  };
  const unfollowWorld = world.subscribe(followWorld);
  if (shared) followers.set(world, (followers.get(world) ?? 0) + 1);
  followWorld(world.getState());
  return api;
}
