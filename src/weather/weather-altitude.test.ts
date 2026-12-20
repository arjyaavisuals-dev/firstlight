import { describe, expect, it } from 'vitest';
import {
  LIGHTNING_ALTITUDE_BOTTOM_GONE_M,
  RADAR_ALTITUDE_BOTTOM_GONE_M,
  RADAR_ALTITUDE_TOP_GONE_M,
  cameraHeightM,
  lightningAltitudeOpacityFactor,
  radarAltitudeOpacityFactor,
} from './weather-altitude';

describe('altitude envelopes', () => {
  it('keeps the numbers of the original view bands', () => {
    expect(RADAR_ALTITUDE_TOP_GONE_M).toBe(2_688_000);
    expect(RADAR_ALTITUDE_BOTTOM_GONE_M).toBe(39_600);
    expect(LIGHTNING_ALTITUDE_BOTTOM_GONE_M).toBe(105_600);
  });

  it('returns full opacity when there is no height', () => {
    expect(radarAltitudeOpacityFactor(NaN)).toBe(1);
    expect(radarAltitudeOpacityFactor(0)).toBe(1);
    expect(lightningAltitudeOpacityFactor(-5)).toBe(1);
  });

  it('radar is full across Country and Regional', () => {
    expect(radarAltitudeOpacityFactor(1_000_000, { manualFloor: 0 })).toBe(1);
  });

  it('radar is gone above and below its window when auto-managed', () => {
    expect(radarAltitudeOpacityFactor(3_000_000, { manualFloor: 0 })).toBe(0);
    expect(radarAltitudeOpacityFactor(30_000, { manualFloor: 0 })).toBe(0);
  });

  it('a layer switched on by hand keeps its floor', () => {
    expect(radarAltitudeOpacityFactor(50_000_000)).toBe(0.55);
    expect(lightningAltitudeOpacityFactor(10_000)).toBe(0.55);
  });

  it('lightning is full from 350 km up', () => {
    expect(lightningAltitudeOpacityFactor(400_000, { manualFloor: 0 })).toBe(1);
    expect(lightningAltitudeOpacityFactor(50_000, { manualFloor: 0 })).toBe(0);
  });

  it('turns a zoom into a height that falls as the map zooms in', () => {
    const view = (zoom: number) => ({ getZoom: () => zoom, getCenter: () => ({ lat: 0 }), getContainer: () => ({ clientHeight: 800 }) as HTMLElement });
    expect(cameraHeightM(view(10))).toBeLessThan(cameraHeightM(view(2)));
    expect(cameraHeightM(view(2))).toBeGreaterThan(1_000_000);
  });
});
