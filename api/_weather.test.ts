import { describe, expect, it } from 'vitest';
import { parseWeatherCapabilities, tileLngLatBounds, tileMercatorBounds } from './_weather';

const XML = `<WMS_Capabilities><Capability><Layer><Name>root</Name><Layer><Name>conus_base_reflectivity_mosaic</Name>
<EX_GeographicBoundingBox><westBoundLongitude>-130</westBoundLongitude><eastBoundLongitude>-60</eastBoundLongitude>
<southBoundLatitude>20</southBoundLatitude><northBoundLatitude>55</northBoundLatitude></EX_GeographicBoundingBox>
<Dimension name="time" units="ISO8601" default="2026-12-20T10:00:00.000Z">2026-12-20T09:40:00.000Z,2026-12-20T09:50:00.000Z,2026-12-20T10:00:00.000Z</Dimension>
</Layer></Layer></Capability></WMS_Capabilities>`;
const NOW = Date.parse('2026-12-20T10:05:00.000Z');

describe('parseWeatherCapabilities', () => {
  it('reads the bounds and the recent frames of the named layer', () => {
    const out = parseWeatherCapabilities(XML, 'radar', NOW);
    expect(out.bounds).toEqual({ west: -130, south: 20, east: -60, north: 55 });
    expect(out.times).toEqual(['2026-12-20T09:40:00.000Z', '2026-12-20T09:50:00.000Z', '2026-12-20T10:00:00.000Z']);
  });

  it('refuses a layer that is not there', () => {
    expect(() => parseWeatherCapabilities(XML, 'lightning', NOW)).toThrow('invalid_weather_metadata');
  });

  it('refuses entities and frames from the future', () => {
    expect(() => parseWeatherCapabilities(`<!DOCTYPE x>${XML}`, 'radar', NOW)).toThrow();
    expect(() => parseWeatherCapabilities(XML, 'radar', Date.parse('2026-12-20T09:00:00.000Z'))).toThrow();
  });

  it('says when every frame is more than a day old', () => {
    expect(() => parseWeatherCapabilities(XML, 'radar', Date.parse('2026-12-22T10:00:00.000Z'))).toThrow('weather_observations_expired');
  });
});

describe('tile bounds', () => {
  it('level 0 is the whole mercator square', () => {
    const half = 20037508.342789244;
    expect(tileMercatorBounds(0, 0, 0)).toEqual([-half, -half, half, half]);
  });

  it('turns a tile into degrees', () => {
    const b = tileLngLatBounds(1, 1, 0);
    expect(b.west).toBe(0);
    expect(b.east).toBe(180);
    expect(b.south).toBeCloseTo(0, 6);
    expect(b.north).toBeCloseTo(85.0511, 3);
  });

  it('refuses a tile that does not exist', () => {
    expect(() => tileMercatorBounds(1, 2, 0)).toThrow('invalid_weather_tile');
    expect(() => tileMercatorBounds(9, 0, 0)).toThrow('invalid_weather_tile');
  });
});
