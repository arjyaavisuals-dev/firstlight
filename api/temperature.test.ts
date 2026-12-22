import { describe, expect, it } from 'vitest';
import { DATA_BOUNDS, GRID_STEP, gridDims, gridToImage } from './temperature';

describe('gridToImage', () => {
  const { rows, cols } = gridDims();
  // Every cell holds its own row and column, so any mix-up shows.
  const grid = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) grid[r * cols + c] = r * 1000 + c;
  const image = gridToImage(grid);

  it('keeps every value', () => {
    expect(image.length).toBe(rows * cols);
    expect(Array.from(image).sort((a, b) => a - b)).toEqual(Array.from(grid).sort((a, b) => a - b));
  });

  it('puts the northern row first, west to east', () => {
    // The grid runs south to north, so its last row is the top of the image.
    expect(image[0]).toBe((rows - 1) * 1000);
    expect(image[cols - 1]).toBe((rows - 1) * 1000 + (cols - 1));
    expect(image[(rows - 1) * cols]).toBe(0);
    expect(image[rows * cols - 1]).toBe(cols - 1);
  });
});

describe('DATA_BOUNDS', () => {
  const { rows, cols } = gridDims();
  const [west, south, east, north] = DATA_BOUNDS;

  it('is one grid step per pixel', () => {
    expect((east - west) / cols).toBe(GRID_STEP);
    expect((north - south) / rows).toBe(GRID_STEP);
  });

  it('puts the outermost grid points at the middle of the outermost pixels', () => {
    expect(west + GRID_STEP / 2).toBe(-180);
    expect(north - GRID_STEP / 2).toBe(80);
    expect(south + GRID_STEP / 2).toBe(-80);
  });
});
