import { describe, expect, it } from 'vitest';
import { MAX_C, MIN_C, colorAt, formatValue, fromUnit, gradient, percentAt, ticks, toUnit } from './temperature-scale';

describe('colorAt', () => {
  it('clamps beyond either end of the ramp', () => {
    expect(colorAt(-100)).toEqual(colorAt(-40));
    expect(colorAt(100)).toEqual(colorAt(48));
  });
  it('is exact on a stop and between neighbours in between', () => {
    expect(colorAt(0)).toEqual([120, 200, 240]);
    const [r] = colorAt(5);
    expect(r).toBeGreaterThan(120);
    expect(r).toBeLessThan(150);
  });
});

describe('percentAt', () => {
  it('puts the hot end at the top and the cold end at the bottom', () => {
    expect(percentAt(MAX_C)).toBe(0);
    expect(percentAt(MIN_C)).toBe(100);
  });
  it('puts freezing a little past the middle', () => {
    expect(percentAt(0)).toBeCloseTo(54.545, 2);
  });
});

describe('units', () => {
  it('converts both ways', () => {
    expect(toUnit(100, 'F')).toBe(212);
    expect(toUnit(-40, 'F')).toBe(-40);
    expect(toUnit(25, 'C')).toBe(25);
    expect(fromUnit(212, 'F')).toBeCloseTo(100);
    expect(fromUnit(25, 'C')).toBe(25);
  });
});

describe('ticks', () => {
  it('numbers every ten degrees C and ticks every five', () => {
    const all = ticks('C');
    expect(all.filter(t => t.major).map(t => t.value)).toEqual([-40, -30, -20, -10, 0, 10, 20, 30, 40]);
    expect(all[0]!.value).toBe(-40);
    expect(all[0]!.percent).toBeCloseTo(100);
    expect(all[all.length - 1]!.value).toBe(45);
  });
  it('numbers every twenty degrees F and ticks every ten', () => {
    const all = ticks('F');
    expect(all.filter(t => t.major).map(t => t.value)).toEqual([-40, -20, 0, 20, 40, 60, 80, 100]);
    expect(all[0]!.percent).toBeCloseTo(100);
    // 32 F is freezing, wherever the ruler is in between.
    expect(percentAt(fromUnit(32, 'F'))).toBeCloseTo(percentAt(0));
  });
});

describe('formatValue', () => {
  it('uses a real minus sign and never shows a negative zero', () => {
    expect(formatValue(-5)).toBe('\u22125');
    expect(formatValue(12)).toBe('12');
    expect(formatValue(-0.4)).toBe('0');
  });
});

describe('gradient', () => {
  it('runs from the hot colour at the top to the cold colour at the bottom', () => {
    const css = gradient();
    expect(css.startsWith('linear-gradient(to bottom, rgb(120, 0, 30) 0.00%')).toBe(true);
    expect(css.endsWith('rgb(58, 12, 120) 100.00%)')).toBe(true);
  });
});
