import { describe, expect, it } from 'vitest';
import { DATA_BOUNDS, FIELDS, GRID_STEP, gridDims, gridFromGfs, gridToImage, hourlyMean, radarBytes } from './temperature';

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

describe('field units', () => {
  const gfs = (value: number) => ({ ni: 360, nj: 181, la1: 90, lo1: 0, values: new Float32Array(360 * 181).fill(value) });

  it('reads temperature in degrees C by default', () => {
    expect(gridFromGfs(gfs(273.15))[0]).toBeCloseTo(0, 3);
  });

  it('reads pressure in hPa', () => {
    expect(gridFromGfs(gfs(101325), FIELDS.pressure.convert)[0]).toBeCloseTo(1013.25, 2);
  });
});

describe('radarBytes', () => {
  it('stores dBZ x 4, north first from -180, with no echo as 0', () => {
    const values = new Float32Array(1440 * 721).fill(-20);
    values[40 * 1440 + 720] = 30; // 80 N, 180 E
    const { data, width, height } = radarBytes({ ni: 1440, nj: 721, la1: 90, lo1: 0, values });
    expect([width, height]).toEqual([1440, 641]);
    expect(data[0]).toBe(120);
    expect(data[1]).toBe(0);
  });
});

describe('hourlyMean', () => {
  it('takes the last hour out of a running average', () => {
    // 100, 200 and 600 in hours 1 to 3: the averages are 150 after two and 300 after three.
    expect(Array.from(hourlyMean(9, [300], [150]))).toEqual([600]);
    expect(Array.from(hourlyMean(7, [100], null))).toEqual([100]);
  });
});
