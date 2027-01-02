import { describe, expect, it } from 'vitest';
import { projector, unit, type View } from './orbit-math';

const view: View = { lng: 0, lat: 0, zoom: 2, bearing: 0, pitch: 0, fov: 36.87, height: 800, cx: 600, cy: 400 };

describe('orbit projection', () => {
  const project = projector(view);

  it('puts the point looked at in the middle, and a satellite above it there too', () => {
    for (const radius of [1, 1.1]) {
      const [x, y] = project(...unit(0, 0, radius))!;
      expect(x).toBeCloseTo(600);
      expect(y).toBeCloseTo(400);
    }
  });

  it('has east to the right and north up', () => {
    expect(project(...unit(10, 0))![0]).toBeGreaterThan(600);
    expect(project(...unit(0, 10))![1]).toBeLessThan(400);
  });

  it('hides what is behind the Earth but not what stands out past its edge', () => {
    expect(project(...unit(180, 0, 1.1))).toBeNull();
    expect(project(...unit(100, 0, 6.6))).not.toBeNull();
  });
});
