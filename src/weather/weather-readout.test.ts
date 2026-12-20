import { afterEach, describe, expect, it, vi } from 'vitest';
import { compass, createViewWeather, readOpenMeteo, weatherConditionText, weatherPoint, type Brief, type ReadoutInput, type ReadoutState } from './weather-readout';

const reading = (temperatureC: number) => ({
  temperatureC,
  apparentC: null,
  humidity: null,
  windMs: null,
  windDeg: null,
  cloud: null,
  precipMm: null,
  pressureHpa: null,
  code: 1,
  observedAt: '2026-12-20T10:00:00.000Z',
  timeZone: 'UTC',
  utcOffsetSeconds: 0,
});

describe('weatherPoint', () => {
  it('rounds to five decimals', () => {
    expect(weatherPoint({ lat: 1.123456789, lon: 2 })).toBe('1.12346,2');
  });

  it('is empty without a centre', () => {
    expect(weatherPoint(null)).toBe('');
    expect(weatherPoint({ lat: NaN, lon: 2 })).toBe('');
  });
});

describe('words', () => {
  it('names a weather code and falls back', () => {
    expect(weatherConditionText(95)).toBe('Thunderstorm');
    expect(weatherConditionText(null)).toBe('Current conditions');
    expect(weatherConditionText(1234)).toBe('Current conditions');
  });

  it('gives the compass point of a wind', () => {
    expect(compass(0)).toBe('N');
    expect(compass(90)).toBe('E');
    expect(compass(225)).toBe('SW');
    expect(compass(-90)).toBe('W');
    expect(compass(null)).toBe('');
  });
});

describe('createViewWeather', () => {
  afterEach(() => vi.useRealTimers());

  function setup(brief: Brief | null = { coordinates: { latitude: 10, longitude: 20 }, weather: reading(21) }) {
    vi.useFakeTimers();
    const states: ReadoutState[] = [];
    let input: ReadoutInput = { shown: true, moving: false, mountId: 1, center: { lat: 10, lon: 20 } };
    const read = vi.fn(async () => brief);
    const view = createViewWeather({ read, publish: state => states.push(state), readCurrentInput: () => input });
    return { view, read, states, set: (next: Partial<ReadoutInput>) => (input = { ...input, ...next }), get input() { return input; } };
  }

  it('reads the centre once the map has held still', async () => {
    const s = setup();
    s.view.update(s.input);
    expect(s.read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(450);
    expect(s.read).toHaveBeenCalledWith(10, 20, expect.objectContaining({ exactPoint: true }));
    expect(s.states.at(-1)?.reading?.temperatureC).toBe(21);
    expect(s.states.at(-1)?.zone).toEqual({ point: '10,20', timeZone: 'UTC', utcOffsetSeconds: 0 });
    expect(s.states.at(-1)?.pending).toBe(false);
  });

  it('does not read while the map moves or the readout is hidden', async () => {
    const s = setup();
    s.set({ moving: true });
    s.view.update(s.input);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.read).not.toHaveBeenCalled();
    s.set({ moving: false, shown: false });
    s.view.update(s.input);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.read).not.toHaveBeenCalled();
  });

  it('drops a read the map moved away from', async () => {
    const s = setup();
    s.view.update(s.input);
    s.set({ center: { lat: 11, lon: 20 } });
    await vi.advanceTimersByTimeAsync(450);
    expect(s.read).not.toHaveBeenCalled();
  });

  it('says it failed when there is no reading, and waits a minute to try again', async () => {
    const s = setup(null);
    s.view.update(s.input);
    await vi.advanceTimersByTimeAsync(450);
    expect(s.states.at(-1)?.failed).toBe(true);
    s.view.pulse();
    await vi.advanceTimersByTimeAsync(450);
    expect(s.read).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    s.view.pulse();
    await vi.advanceTimersByTimeAsync(450);
    expect(s.read).toHaveBeenCalledTimes(2);
  });

  it('stops for good', async () => {
    const s = setup();
    s.view.update(s.input);
    s.view.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.read).not.toHaveBeenCalled();
  });
});

describe('readOpenMeteo', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns the answer into a reading with the instant it was observed', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ timezone: 'Asia/Kolkata', utc_offset_seconds: 19800, current: { time: '2026-12-20T15:30', temperature_2m: 24.5, apparent_temperature: 25, relative_humidity_2m: 60, cloud_cover: 20, pressure_msl: 1012, wind_speed_10m: 3.2, wind_direction_10m: 45, precipitation: 0, weather_code: 2 } }),
    );
    const brief = await readOpenMeteo(26.1, 91.7);
    expect(brief?.weather?.temperatureC).toBe(24.5);
    expect(brief?.weather?.observedAt).toBe('2026-12-20T10:00:00.000Z');
    expect(brief?.weather?.timeZone).toBe('Asia/Kolkata');
    expect(brief?.coordinates).toEqual({ latitude: 26.1, longitude: 91.7 });
  });

  it('is null when the service answers with an error or no temperature', async () => {
    vi.stubGlobal('fetch', async () => new Response('no', { status: 500 }));
    expect(await readOpenMeteo(1, 2)).toBeNull();
    vi.stubGlobal('fetch', async () => Response.json({ current: { time: '2026-12-20T10:00' } }));
    expect(await readOpenMeteo(1, 2)).toBeNull();
  });
});
