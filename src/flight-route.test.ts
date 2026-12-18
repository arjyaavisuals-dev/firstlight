import { describe, expect, it } from 'vitest';
import { estimateTimes, haversineKm, plausible } from '../api/_route-math';
import { lookupAirport } from '../api/_airports';

const JFK = { lat: 40.6399, lng: -73.7787 };
const LHR = { lat: 51.47, lng: -0.4543 };

describe('haversineKm', () => {
  it('measures New York to London at about 5,540 km', () => {
    expect(haversineKm(JFK.lat, JFK.lng, LHR.lat, LHR.lng)).toBeGreaterThan(5500);
    expect(haversineKm(JFK.lat, JFK.lng, LHR.lat, LHR.lng)).toBeLessThan(5600);
  });
  it('is zero for the same point', () => {
    expect(haversineKm(10, 20, 10, 20)).toBe(0);
  });
});

describe('estimateTimes', () => {
  const now = Date.UTC(2026, 0, 1, 12);
  it('puts a plane at the origin at 0% with arrival hours away', () => {
    const t = estimateTimes(JFK, LHR, JFK, 480, now);
    expect(t.progress).toBe(0);
    expect(Date.parse(t.arrivalTime)).toBeGreaterThan(now + 5 * 3_600_000);
    expect(Date.parse(t.departureTime)).toBe(now);
  });
  it('puts a plane at the destination at 100% and arriving now', () => {
    const t = estimateTimes(JFK, LHR, LHR, 480, now);
    expect(t.progress).toBe(1);
    expect(Date.parse(t.arrivalTime)).toBe(now);
  });
  it('falls back to 800 km/h when the speed is missing or too slow to be flying', () => {
    expect(estimateTimes(JFK, LHR, JFK, null, now).arrivalTime).toBe(estimateTimes(JFK, LHR, JFK, 10, now).arrivalTime);
  });
});

describe('plausible', () => {
  it('accepts a plane midway along the route', () => {
    expect(plausible({ origin: JFK, destination: LHR }, 52, -35)).toBe(true);
  });
  it('rejects a plane far from both ends, where the callsign is probably another leg', () => {
    expect(plausible({ origin: JFK, destination: LHR }, -33.9, 151.2)).toBe(false);
  });
  it('rejects a route shorter than 30 km as bad data', () => {
    expect(plausible({ origin: JFK, destination: { lat: JFK.lat + 0.1, lng: JFK.lng } }, JFK.lat, JFK.lng)).toBe(false);
  });
});

describe('airport lookup', () => {
  it('finds an airport by ICAO or IATA code', () => {
    expect(lookupAirport('KJFK')?.city).toBe('New York');
    expect(lookupAirport('lhr')?.icao).toBe('EGLL');
  });
  it('returns null for a code it does not have', () => {
    expect(lookupAirport('ZZZZ')).toBeNull();
  });
});
