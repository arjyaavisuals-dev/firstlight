import { describe, expect, it } from 'vitest';
import { createChaseRig } from './plane-3d-rig';

describe('createChaseRig', () => {
  it('starts where it is asked to', () => {
    expect(createChaseRig().step({ headingDeg: 90, distance: 2 }, 0)).toEqual({ headingDeg: 90, distance: 2 });
  });

  it('turns the short way through north, lagging behind', () => {
    const rig = createChaseRig();
    rig.step({ headingDeg: 350, distance: 1 }, 0);
    const { headingDeg } = rig.step({ headingDeg: 10, distance: 1 }, 0.1);
    expect(headingDeg).toBeGreaterThan(350);
    expect(headingDeg).toBeLessThan(360);
  });

  it('moves part of the way to a new distance, and jumps when asked', () => {
    const rig = createChaseRig();
    rig.step({ headingDeg: 0, distance: 1 }, 0);
    const { distance } = rig.step({ headingDeg: 0, distance: 4 }, 0.1);
    expect(distance).toBeGreaterThan(1);
    expect(distance).toBeLessThan(4);
    expect(rig.step({ headingDeg: 0, distance: 4 }, 0.1, true).distance).toBe(4);
  });
});
