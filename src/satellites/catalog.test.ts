import { describe, expect, it } from 'vitest';
import { addGroup, ownerName, type Satellite } from './catalog';

describe('satellite catalog', () => {
  it('names owners', () => {
    expect(ownerName('CIS')).toBe('Russia');
    expect(ownerName('ESA')).toBe('ESA');
    expect(ownerName('')).toBe('');
  });

  it('adds each object once', () => {
    const catalog = new Map<number, Satellite>();
    const feed = { gp: [[25544, 'ISS (ZARYA)', '1998-067A', '2026-12-25T00:00:00', 15.5, 0, 51.6, 0, 0, 0, 0, 0, 0]] };
    expect(addGroup(catalog, 'stations', feed, new Map())).toHaveLength(1);
    expect(addGroup(catalog, 'visual', feed, new Map())).toHaveLength(0);
    expect(catalog.get(25544)).toMatchObject({ classId: 'stations', groups: ['stations', 'visual'] });
  });
});
