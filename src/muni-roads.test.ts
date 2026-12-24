import { describe, expect, it } from 'vitest';
import { along, roadGraph } from './muni-roads';

// A street going east, then one going north from its end.
const roads = roadGraph([[[-122.44, 37.76], [-122.438, 37.76]], [[-122.438, 37.76], [-122.438, 37.762]]]);

describe('roads', () => {
  it('snaps a position beside a street onto it', () => {
    expect(roads.snap([-122.439, 37.7601])!.at[1]).toBeCloseTo(37.76, 6);
    expect(roads.snap([-122.439, 37.77])).toBeNull();
  });

  it('goes round the corner, facing the way it travels', () => {
    const way = roads.path(roads.snap([-122.4395, 37.76])!, roads.snap([-122.438, 37.7615])!, 1000)!;
    expect(way).toContainEqual([-122.438, 37.76]);
    expect(along(way, 0).bearing).toBeCloseTo(90, 0);
    expect(along(way, 1).bearing).toBeCloseTo(0, 0);
  });

  it('faces along the street on the side nearer the reported heading', () => {
    expect(roads.facing(roads.snap([-122.439, 37.76])!, 250)).toBeCloseTo(270, 0);
  });
});
