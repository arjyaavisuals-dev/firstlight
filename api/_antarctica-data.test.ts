import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { camerasNear } from '../src/antarctica';

const read = (file: string) => JSON.parse(readFileSync(`public/antarctica/${file}.geojson`, 'utf8'));

describe('Antarctica data', () => {
  it('has the three Indian stations with every field', () => {
    const features = read('stations').features;
    const india = features.filter((f: any) => f.properties.country === 'India');
    expect(india.length).toBe(3);
    for (const f of features)
      for (const key of ['name', 'country', 'operator', 'status', 'elevationM', 'foundedYear', 'region', 'sourceUrl'])
        expect(key in f.properties).toBe(true);
  });

  it('stays small', () => {
    const size = ['stations', 'protected-areas'].reduce((n, f) => n + statSync(`public/antarctica/${f}.geojson`).size, 0);
    expect(size < 150_000).toBe(true);
  });

  it('finds the webcams at a station', () => {
    expect(camerasNear(-66.282343, 110.526792).length).toBe(1);
    expect(camerasNear(-70.766834, 11.730783).length).toBe(0);
  });
});
