import { describe, expect, it } from 'vitest';
import { lowestHeight, terrainTile } from './city-3d-ground';

describe('terrain under the photorealistic tiles', () => {
  it('finds the tile holding a point, rows from the south', () => {
    expect(terrainTile(-180, -90, 0)).toEqual({ x: 0, y: 0 });
    expect(terrainTile(10, 10, 0)).toEqual({ x: 1, y: 0 });
    expect(terrainTile(180, 90, 1)).toEqual({ x: 0, y: 1 });
  });

  it('reads the lowest height from a tile header', () => {
    const tile = new ArrayBuffer(92);
    new DataView(tile).setFloat32(24, -33.5, true);
    expect(lowestHeight(tile)).toBeCloseTo(-33.5);
  });

  it('refuses something that is not a tile', () => {
    expect(() => lowestHeight(new ArrayBuffer(10))).toThrow();
  });
});
