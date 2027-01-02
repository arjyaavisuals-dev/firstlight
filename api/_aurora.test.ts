import { describe, expect, it } from 'vitest';
import { packGrid, stormScale } from './_aurora';

describe('packGrid', () => {
  it('moves the eastern longitudes to the start of each row', () => {
    const grid = packGrid([[0, -90, 1], [179, -90, 2], [180, -90, 3], [359, 90, 4]]);
    expect(grid.length).toBe(360 * 181);
    expect(grid[180]).toBe(1);
    expect(grid[359]).toBe(2);
    expect(grid[0]).toBe(3);
    expect(grid[180 * 360 + 179]).toBe(4);
  });
});

describe('stormScale', () => {
  it('follows the NOAA G levels', () => {
    expect([4.33, 4.67, 5.67, 6.67, 7.67, 8.67, 9].map(stormScale)).toEqual([null, 'G1', 'G2', 'G3', 'G4', 'G4', 'G5']);
  });
});
