import { describe, expect, it } from 'vitest';
import { groundPx, liftOf, phaseOf, stepLift } from './ground-flight';

describe('takeoff and landing', () => {
  it('names the phase', () => {
    expect(phaseOf({ grounded: true })).toBe('ground');
    expect(phaseOf({ alt: 600, speed_knots: 170, vertical_rate: 1800 })).toBe('takeoff');
    expect(phaseOf({ alt: 600, speed_knots: 140, vertical_rate: -700 })).toBe('landing');
    expect(phaseOf({ alt: 11_000, speed_knots: 450, vertical_rate: -700 })).toBe('cruise');
  });
  it('keeps a parked plane to the map scale', () => {
    expect(groundPx(10, 0, 32)).toBe(6);
    expect(groundPx(15, 0, 32)).toBeCloseTo(18.8, 0);
    expect(groundPx(19, 0, 32)).toBe(32);
  });
  it('lifts off gradually', () => {
    expect(liftOf({ grounded: true })).toBe(0);
    expect(stepLift(0, 1, 3)).toBe(0.5);
    expect(stepLift(1, 0, 60)).toBe(0);
  });
});
