import { describe, expect, it } from 'vitest';
import { visibleTiles, type View } from './live-clouds-tiles';

const view: View = { zoom: 1.4, lng: 0, lat: 20, west: -90, east: 90, south: -40, north: 70 };
const keys = (v: View) => visibleTiles(v, 6, 96).map(t => `${t.canonical.z}/${t.canonical.x}/${t.canonical.y}`);

describe('visibleTiles', () => {
  it('takes the whole world from far out', () => {
    expect(new Set(keys(view)).size).toBe(16);
  });

  it('takes only what is in view when closer, across the date line too', () => {
    const near = keys({ zoom: 5, lng: 180, lat: 0, west: 175, east: -175, south: -5, north: 5 });
    expect(near).toContain('6/63/31');
    expect(near).toContain('6/0/32');
    expect(near.length).toBeLessThan(20);
  });

  it('goes a level out rather than ask for too many', () => {
    expect(visibleTiles({ ...view, zoom: 6 }, 6, 96).length).toBeLessThanOrEqual(96);
  });
});
