import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLocalWorldClock, createWeatherClock } from './weather-clock';
import { createWeatherLayer } from './weather-layer';
import type { WeatherRendering } from './weather-rendering';
import type { WeatherFeed, WeatherSnapshot } from './weather-source';

// The tests run in plain Node: the layer only needs a page that is visible and a window to send events to.
beforeAll(() => {
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal('window', new EventTarget());
});
afterAll(() => vi.unstubAllGlobals());

const MIN = 60_000;
const stamp = (minutesAgo: number) => new Date(Math.floor((Date.now() - minutesAgo * MIN) / MIN) * MIN).toISOString();

function snapshot(product: WeatherSnapshot['product'], times: string[]): WeatherSnapshot {
  return {
    schemaVersion: 1,
    product,
    title: 't',
    coverage: 'c',
    description: 'd',
    source: 'NOAA nowCOAST',
    attribution: 'NOAA',
    bounds: { west: -130, south: 20, east: -60, north: 55 },
    times,
    latest: times.at(-1) ?? null,
    time: times.at(-1) ?? null,
    observedAt: times.at(-1) ?? null,
    fetchedAt: Date.now(),
    stale: false,
    unavailable: false,
    reason: null,
    tileSize: 256,
    maxLevel: 8,
    tilingScheme: 'webmercator',
  };
}

const fakeMap = () =>
  ({
    on: vi.fn(),
    off: vi.fn(),
    getZoom: () => 4,
    getCenter: () => ({ lat: 40, lng: -100, wrap() { return { lat: 40, lng: -100 }; } }),
    getContainer: () => ({ clientHeight: 800 }),
    fitBounds: vi.fn(),
  }) as never;

function fakeRendering(): WeatherRendering & { shown: () => string | null } {
  let time: string | null = null;
  return {
    setFrame: vi.fn(async (_m, t) => {
      time = t;
      return true;
    }),
    prefetch: vi.fn(async () => {}),
    cancelPrefetch: vi.fn(),
    clear: vi.fn(() => {
      time = null;
    }),
    rehome: vi.fn(),
    setAlpha: vi.fn(),
    setHidden: vi.fn(),
    updateSnapshot: vi.fn(),
    getDiagnostics: () => ({ time, loading: false, error: null }),
    destroy: vi.fn(),
    shown: () => time,
  };
}

function setup(id = 'weather-radar') {
  const rendering = fakeRendering();
  const times = [stamp(20), stamp(10), stamp(0)];
  const feed: WeatherFeed = { getSnapshot: vi.fn(async ({ product }) => snapshot(product, times)) };
  const world = createLocalWorldClock();
  const clock = createWeatherClock({ world });
  const onChange = vi.fn();
  const layer = createWeatherLayer({ map: fakeMap(), feed, clock, id, onChange, createRendering: () => rendering });
  layer.init();
  return { layer, rendering, feed, clock, world, times, onChange };
}

describe('the weather layer', () => {
  it('is off until it is enabled, and fetches nothing', async () => {
    const { layer, feed } = setup();
    expect(layer.isEnabled()).toBe(false);
    expect(await layer.update()).toBe(false);
    expect(feed.getSnapshot).not.toHaveBeenCalled();
  });

  it('shows the latest frame once enabled and updated', async () => {
    const { layer, rendering, times } = setup();
    layer.enable();
    await layer.update();
    expect(rendering.setFrame).toHaveBeenCalledWith(expect.anything(), times[2], expect.anything());
    const stats = layer.getStats();
    expect(stats.count).toBe(1);
    expect(stats.countLabel).toBe('Observed');
    expect(stats.source).toBe('NOAA nowCOAST');
  });

  it('words its row the way the original does', async () => {
    const { layer } = setup();
    layer.enable();
    await layer.update();
    const row = layer.getRowControls();
    expect(row.summary.label).toBe('Rain radar · US');
    expect(row.summary.units).toBe('dBZ');
    expect(row.summary.detail).toMatch(/^Observed · \d+ \w+ \d\d:\d\d UTC · \d+m ago/);
    expect(row.legend.map(entry => entry.label)).toEqual(['10', '20', '30', '40', '50', '60', '70', '80']);
    expect(row.legend[0]?.blurb).toBe('10 dBZ radar reflectivity');
    expect(row.summary.settings.map(setting => setting.id)).toEqual(['opacity']);
    expect(row.summary.actions.map(chip => chip.id)).toEqual(['coverage']);
  });

  it('lightning has its own legend and units', async () => {
    const { layer } = setup('weather-lightning');
    layer.enable();
    await layer.update();
    const row = layer.getRowControls();
    expect(row.summary.label).toBe('Lightning density · 15 min');
    expect(row.legend.at(-1)?.label).toBe('300+');
    expect(row.info).toContain('Color: strikes/km²/min ×10³');
  });

  it('satellite adds region and image settings with the cloud filter range', async () => {
    const { layer } = setup('weather-clouds');
    layer.enable();
    await layer.update();
    const row = layer.getRowControls();
    expect(row.summary.settings.map(setting => setting.id)).toEqual(['region', 'image', 'opacity']);
    const image = row.summary.settings.find(setting => setting.id === 'image');
    expect(image?.range).toMatchObject({ min: 0, max: 100, value: 100, param: 'infrared' });
    expect(layer.getParams()).toEqual({ product: 'clouds-regional', opacity: 'strong', infrared: 100 });
  });

  it('moves the cloud filter without clearing the shown frame first', async () => {
    const { layer, rendering, times } = setup('weather-clouds');
    layer.enable();
    await layer.update();
    layer.setParams({ infrared: 40 });
    expect(layer.getParams()).toMatchObject({ infrared: 40 });
    // The frame on screen stays until the one at the new strength is in: clearing it left the map bare.
    expect(rendering.clear).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(rendering.setFrame).toHaveBeenLastCalledWith(expect.anything(), times[2], { signal: expect.anything(), infrared: 40 }));
    expect(layer.getStats().count).toBe(1);
  });

  it('opacity chips change the alpha', async () => {
    const { layer, rendering } = setup();
    layer.enable();
    await layer.update();
    layer.setParams({ opacity: 'light' });
    expect(layer.getParams()).toEqual({ opacity: 'light' });
    expect(rendering.setAlpha).toHaveBeenCalled();
  });

  it('drops everything when it is disabled', async () => {
    const { layer, rendering } = setup();
    layer.enable();
    await layer.update();
    layer.disable();
    expect(layer.isEnabled()).toBe(false);
    expect(rendering.clear).toHaveBeenCalled();
    expect(layer.getStats().count).toBe(0);
  });

  it('shows history at the time the clock is moved to', async () => {
    const { layer, rendering, world, times } = setup();
    layer.enable();
    await layer.update();
    world.seek(Date.parse(times[1]!));
    await vi.waitFor(() => expect(rendering.setFrame).toHaveBeenLastCalledWith(expect.anything(), times[1], expect.anything()));
    await vi.waitFor(() => expect(layer.getStats().countLabel).toBe('History'));
  });

  it('says so when the source is unavailable', async () => {
    const { layer, feed } = setup();
    (feed.getSnapshot as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ...snapshot('radar', []), unavailable: true });
    layer.enable();
    await layer.update();
    expect(layer.getRowControls().summary.status).toBe('Weather source unavailable; previous observation retained');
  });

  it('flies to the coverage and stops the turning first', async () => {
    const map = fakeMap();
    const stop = vi.fn();
    window.addEventListener('stop-spin', stop);
    const feed: WeatherFeed = { getSnapshot: async ({ product }) => snapshot(product, [stamp(0)]) };
    const clock = createWeatherClock({ world: createLocalWorldClock() });
    const layer = createWeatherLayer({ map, feed, clock, createRendering: () => fakeRendering() });
    layer.init();
    layer.enable();
    await layer.update();
    layer.setParams({ focus: true });
    expect(stop).toHaveBeenCalled();
    expect((map as { fitBounds: ReturnType<typeof vi.fn> }).fitBounds).toHaveBeenCalledWith(
      [
        [-130, 20],
        [-60, 55],
      ],
      expect.objectContaining({ maxZoom: 6 }),
    );
    window.removeEventListener('stop-spin', stop);
  });
});
