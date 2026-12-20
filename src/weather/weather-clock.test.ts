import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  atLeastFrameSpacing,
  createLocalWorldClock,
  createWeatherClock,
  frameSpacingMs,
  moveWorldTime,
  type ClockProduct,
} from './weather-clock';

const MIN = 60_000;
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 20, 10, 0) + minutes * MIN).toISOString();

describe('frame spacing', () => {
  it('is the median gap between the latest frames', () => {
    expect(frameSpacingMs([at(0), at(10), at(20), at(30)])).toBe(10 * MIN);
    expect(frameSpacingMs([at(0), at(10), at(40)])).toBe(20 * MIN);
  });

  it('is null with fewer than two frames, and takes epoch ms too', () => {
    expect(frameSpacingMs([at(0)])).toBeNull();
    expect(frameSpacingMs([])).toBeNull();
    expect(frameSpacingMs(undefined)).toBeNull();
    expect(frameSpacingMs([0, 5 * MIN])).toBe(5 * MIN);
  });

  it('holds a product to one and a half spacings at least', () => {
    expect(atLeastFrameSpacing(30 * MIN, [at(0), at(60), at(120)])).toBe(90 * MIN);
    expect(atLeastFrameSpacing(30 * MIN, [at(0), at(10), at(20)])).toBe(30 * MIN);
    expect(atLeastFrameSpacing(30 * MIN, [])).toBe(30 * MIN);
  });
});

const product = (times: string[], maxGapMs = 30 * MIN): ClockProduct => ({
  id: 'p',
  maxGapMs,
  getTimes: () => times,
  getShownTime: () => null,
  apply: async () => true,
  isSuspended: () => false,
});

describe('the weather clock', () => {
  it('picks the latest frame within the product gap', () => {
    const world = createLocalWorldClock();
    const clock = createWeatherClock({ world });
    clock.register(product([at(0), at(10), at(20)]));
    expect(clock.selectFor('p', at(15))).toBe(at(10));
    expect(clock.selectFor('p', at(20))).toBe(at(20));
    // Before the first frame, and too long after the last: no frame.
    expect(clock.selectFor('p', at(-1))).toBeNull();
    expect(clock.selectFor('p', at(60))).toBeNull();
    expect(clock.selectFor('other', at(10))).toBeNull();
    clock.destroy();
  });

  it('follows the world from latest to history and back', () => {
    const world = createLocalWorldClock();
    const clock = createWeatherClock({ world });
    clock.register(product([at(0), at(10), at(20)]));
    expect(clock.getState().mode).toBe('latest');
    world.seek(Date.parse(at(10)));
    expect(clock.getState().mode).toBe('history');
    expect(clock.getState().products[0]?.selected).toBe(at(10));
    world.goLive();
    expect(clock.getState().mode).toBe('latest');
    clock.destroy();
  });

  it('leaves the world live when the last shared clock is destroyed', () => {
    const world = createLocalWorldClock();
    const clock = createWeatherClock({ world });
    world.seek(1);
    clock.destroy();
    expect(world.getState().live).toBe(true);
  });

  it('refuses the same product twice', () => {
    const clock = createWeatherClock({ world: createLocalWorldClock(), shared: false });
    clock.register(product([at(0)]));
    expect(() => clock.register(product([at(0)]))).toThrow('Duplicate weather product');
    clock.destroy();
  });
});

describe('moveWorldTime', () => {
  const frames = [at(0), at(10), at(20)];

  it('steps to the previous and the next frame', () => {
    const world = createLocalWorldClock();
    world.seek(Date.parse(at(10)));
    moveWorldTime(world, frames, { step: 1 }, true);
    expect(world.getState().timeMs).toBe(Date.parse(at(20)));
    moveWorldTime(world, frames, { step: -1 }, true);
    moveWorldTime(world, frames, { step: -1 }, true);
    expect(world.getState().timeMs).toBe(Date.parse(at(0)));
    // Nothing before the first frame: it stays.
    moveWorldTime(world, frames, { step: -1 }, true);
    expect(world.getState().timeMs).toBe(Date.parse(at(0)));
    world.destroy();
  });

  it('goes live', () => {
    const world = createLocalWorldClock();
    world.seek(5);
    moveWorldTime(world, frames, { latest: true }, true);
    expect(world.getState().live).toBe(true);
  });

  it('does not play with no covered time or when play is not allowed', () => {
    const world = createLocalWorldClock();
    moveWorldTime(world, frames, { play: true }, true);
    expect(world.getState().playing).toBe(false);
    world.register({ id: 'x', coverage: () => ({ start: Date.parse(at(0)), end: Date.parse(at(20)) }) });
    moveWorldTime(world, frames, { play: true }, false);
    expect(world.getState().playing).toBe(false);
  });

  it('starts at the beginning of the covered time and toggles', () => {
    const world = createLocalWorldClock();
    world.register({ id: 'x', coverage: () => ({ start: Date.parse(at(-120)), end: Date.parse(at(-60)) }) });
    moveWorldTime(world, frames, { play: true }, true);
    expect(world.getState().playing).toBe(true);
    expect(world.getState().live).toBe(false);
    expect(world.getState().timeMs).toBeLessThanOrEqual(Date.now());
    moveWorldTime(world, frames, { play: true }, true);
    expect(world.getState().playing).toBe(false);
    world.destroy();
  });
});

describe('the local world clock', () => {
  afterEach(() => vi.useRealTimers());

  it('plays forward and stops at a gate', () => {
    vi.useFakeTimers();
    let now = Date.parse(at(0));
    const world = createLocalWorldClock({ now: () => now, rate: 10 * MIN });
    world.register({ id: 'x', coverage: () => ({ start: Date.parse(at(-100)), end: Date.parse(at(-50)) }) });
    world.seek(Date.parse(at(-100)));
    world.gate('g', Date.parse(at(-95)));
    world.play();
    now += 1000;
    vi.advanceTimersByTime(100);
    now += 1000;
    vi.advanceTimersByTime(100);
    // Ten minutes of weather a second: it would be 20 minutes along, but the gate is at 5.
    expect(world.getState().timeMs).toBe(Date.parse(at(-95)));
    world.gate('g', null);
    now += 1000;
    vi.advanceTimersByTime(100);
    expect(world.getState().timeMs).toBeGreaterThan(Date.parse(at(-95)));
    world.destroy();
  });

  it('waits while a hold is on', () => {
    vi.useFakeTimers();
    let now = Date.parse(at(0));
    const world = createLocalWorldClock({ now: () => now, rate: 10 * MIN });
    world.register({ id: 'x', coverage: () => ({ start: Date.parse(at(-100)), end: Date.parse(at(-50)) }) });
    world.seek(Date.parse(at(-100)));
    const release = world.wait('w');
    world.play();
    now += 1000;
    vi.advanceTimersByTime(100);
    expect(world.getState().timeMs).toBe(Date.parse(at(-100)));
    release();
    now += 1000;
    vi.advanceTimersByTime(100);
    expect(world.getState().timeMs).toBeGreaterThan(Date.parse(at(-100)));
    world.destroy();
  });

  it('goes live when play reaches the present', () => {
    vi.useFakeTimers();
    let now = Date.parse(at(0));
    const world = createLocalWorldClock({ now: () => now, rate: 60 * MIN });
    world.register({ id: 'x', coverage: () => ({ start: Date.parse(at(-20)), end: Date.parse(at(-10)) }) });
    world.seek(Date.parse(at(-20)));
    world.play();
    now += 1000;
    vi.advanceTimersByTime(100);
    expect(world.getState().live).toBe(true);
    expect(world.getState().playing).toBe(false);
    world.destroy();
  });
});
