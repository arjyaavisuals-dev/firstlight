import { describe, expect, it } from 'vitest';
import { classify, type Subject } from './classes';

const of = (s: Partial<Subject>) => classify({ noradId: 1, name: 'X', groups: ['visual'], ...s }, 2026);

describe('satellite classes', () => {
  it('files stations, Starlink and classified satellites', () => {
    expect(of({ noradId: 25544 })).toBe('stations');
    expect(of({ name: 'STARLINK-1008' })).toBe('starlink');
    expect(of({ name: 'USA 224', groups: ['classified'] })).toBe('classified');
  });

  it('files military satellites by group and name, but not GLONASS', () => {
    expect(of({ name: 'UNNAMED', groups: ['military'] })).toBe('military');
    expect(of({ name: 'YAOGAN-30 A' })).toBe('military');
    expect(of({ name: 'COSMOS 2476 (GLONASS)', groups: ['glo-ops'] })).toBe('nav');
  });

  it('leaves out rocket bodies and dead satellites', () => {
    expect(of({ name: 'SL-16 R/B' })).toBeNull();
    expect(of({ name: 'GPS OLD', status: '-' })).toBeNull();
  });

  it('prefers the recorded purpose, then the name, then the group', () => {
    expect(of({ name: 'GPS X', purpose: 'Earth Observation' })).toBe('imaging');
    expect(of({ name: 'GALILEO 5' })).toBe('nav');
    expect(of({ name: 'UNNAMED', groups: ['geo', 'weather'] })).toBe('imaging');
    expect(of({ name: 'UNNAMED' })).toBe('probes');
  });
});
