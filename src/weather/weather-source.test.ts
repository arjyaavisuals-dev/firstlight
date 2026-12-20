import { describe, expect, it } from 'vitest';
import { validateWeatherSnapshot, weatherTileUrl } from './weather-source';

const good = () => ({
  schemaVersion: 1,
  product: 'radar',
  bounds: { west: -130, south: 20, east: -60, north: 55 },
  times: ['2026-12-20T09:50:00.000Z', '2026-12-20T10:00:00.000Z'],
  latest: '2026-12-20T10:00:00.000Z',
  tileSize: 256,
  maxLevel: 8,
  tilingScheme: 'webmercator',
});

describe('validateWeatherSnapshot', () => {
  it('accepts a bounded manifest', () => {
    expect(validateWeatherSnapshot(good(), 'radar').latest).toBe('2026-12-20T10:00:00.000Z');
  });

  it('refuses another product, another schema or no object', () => {
    expect(() => validateWeatherSnapshot(good(), 'lightning')).toThrow('Malformed weather manifest');
    expect(() => validateWeatherSnapshot({ ...good(), schemaVersion: 2 }, 'radar')).toThrow();
    expect(() => validateWeatherSnapshot(null, 'radar')).toThrow();
  });

  it('lets an unavailable manifest through', () => {
    expect(validateWeatherSnapshot({ schemaVersion: 1, product: 'radar', unavailable: true }, 'radar').unavailable).toBe(true);
  });

  it('refuses times that are not rising, not exact or too many', () => {
    expect(() => validateWeatherSnapshot({ ...good(), times: ['2026-12-20T10:00:00.000Z', '2026-12-20T09:50:00.000Z'] }, 'radar')).toThrow();
    expect(() => validateWeatherSnapshot({ ...good(), times: ['2026-12-20 10:00', '2026-12-20T10:00:00.000Z'] }, 'radar')).toThrow();
    const many = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 11, 20, 0, i)).toISOString());
    expect(() => validateWeatherSnapshot({ ...good(), times: many, latest: many.at(-1) }, 'radar')).toThrow();
  });

  it('refuses a latest that is not the last time, and bounds that are out of range', () => {
    expect(() => validateWeatherSnapshot({ ...good(), latest: '2026-12-20T09:50:00.000Z' }, 'radar')).toThrow();
    expect(() => validateWeatherSnapshot({ ...good(), bounds: { west: -200, south: 20, east: -60, north: 55 } }, 'radar')).toThrow();
    expect(() => validateWeatherSnapshot({ ...good(), bounds: { west: -60, south: 20, east: -130, north: 55 } }, 'radar')).toThrow();
  });

  it('refuses another tiling', () => {
    expect(() => validateWeatherSnapshot({ ...good(), tilingScheme: 'geographic' }, 'radar')).toThrow();
    expect(() => validateWeatherSnapshot({ ...good(), tileSize: 512 }, 'radar')).toThrow();
  });
});

describe('weatherTileUrl', () => {
  it('builds a tile template for the weather protocol', () => {
    expect(weatherTileUrl('radar', '2026-12-20T10:00:00.000Z')).toBe('weather://tile?product=radar&time=2026-12-20T10%3A00%3A00.000Z&z={z}&x={x}&y={y}');
  });

  it('adds the strength of the cloud key', () => {
    expect(weatherTileUrl('clouds', '2026-12-20T10:00:00.000Z', 60.4)).toMatch(/&ir=60$/);
    expect(weatherTileUrl('clouds', '2026-12-20T10:00:00.000Z', 400)).toMatch(/&ir=100$/);
  });

  it('refuses a product or a time it does not know', () => {
    expect(() => weatherTileUrl('snow' as never, '2026-12-20T10:00:00.000Z')).toThrow('Invalid weather frame');
    expect(() => weatherTileUrl('radar', 'soon')).toThrow('Invalid weather frame');
  });
});
