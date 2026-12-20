import { describe, expect, it } from 'vitest';
import { insideExtent, weatherDisplay, weatherSourceName } from './weather-display';

describe('weatherDisplay', () => {
  it('is empty without a display object', () => {
    expect(weatherDisplay(undefined)).toEqual({});
    expect(weatherDisplay({})).toEqual({});
    expect(weatherDisplay({ display: [] })).toEqual({});
  });

  it('keeps valid text and drops invalid text', () => {
    const shown = weatherDisplay({ display: { source: ' Met Office ', credit: 'x'.repeat(201), coverage: 'UK\u200b' } });
    expect(shown.source).toBe('Met Office');
    expect(shown.credit).toBeUndefined();
    expect(shown.coverage).toBeUndefined();
  });

  it('keeps a legend only together with its units', () => {
    const legend = [
      { label: 0, color: '#000000' },
      { label: 10, color: '#ffffff' },
    ];
    expect(weatherDisplay({ display: { legend } }).legend).toBeUndefined();
    const both = weatherDisplay({ display: { units: 'mm/h', legend } });
    expect(both.units).toBe('mm/h');
    expect(both.legend).toEqual([
      ['0', '#000000'],
      ['10', '#ffffff'],
    ]);
  });

  it('refuses a legend with a bad colour or a label that loses digits', () => {
    const bad = [
      { label: 0, color: 'red' },
      { label: 1, color: '#ffffff' },
    ];
    expect(weatherDisplay({ display: { units: 'mm', legend: bad } }).legend).toBeUndefined();
    const lossy = [
      { label: '007', color: '#000000' },
      { label: '8', color: '#ffffff' },
    ];
    expect(weatherDisplay({ display: { units: 'mm', legend: lossy } }).legend).toBeUndefined();
  });

  it('names a source only when the name is fit', () => {
    expect(weatherSourceName('NOAA')).toBe('NOAA');
    expect(weatherSourceName('')).toBeUndefined();
    expect(weatherSourceName(5)).toBeUndefined();
  });
});

describe('insideExtent', () => {
  it('tests a plain box', () => {
    const box = { west: -10, south: -5, east: 10, north: 5 };
    expect(insideExtent(box, 0, 0)).toBe(true);
    expect(insideExtent(box, 20, 0)).toBe(false);
    expect(insideExtent(box, 0, 8)).toBe(false);
  });

  it('crosses the antimeridian when west is greater than east', () => {
    const box = { west: 170, south: -20, east: -170, north: 20 };
    expect(insideExtent(box, 175, 0)).toBe(true);
    expect(insideExtent(box, -175, 0)).toBe(true);
    expect(insideExtent(box, 0, 0)).toBe(false);
  });
});
