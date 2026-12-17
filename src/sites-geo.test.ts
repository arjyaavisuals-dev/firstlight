import { describe, expect, it } from 'vitest';
import { boxCentre, pointsOf, type SiteCollection } from './sites-geo';

const square = (x0: number, y0: number, x1: number, y1: number) => ({
  type: 'Polygon',
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});

describe('boxCentre', () => {
  it('returns a point as it is', () => {
    expect(boxCentre({ type: 'Point', coordinates: [-97.5, 30.2] })).toEqual([-97.5, 30.2]);
  });

  it('finds the middle of a polygon', () => {
    expect(boxCentre(square(0, 0, 10, 20))).toEqual([5, 10]);
  });

  it('reads every part of a multipolygon', () => {
    const multi = {
      type: 'MultiPolygon',
      coordinates: [square(0, 0, 2, 2).coordinates, square(8, 8, 10, 10).coordinates],
    };
    expect(boxCentre(multi)).toEqual([5, 5]);
  });

  it('measures a shape across the antimeridian the short way round', () => {
    const centre = boxCentre(square(179, 10, -179, 12))!;
    expect(Math.abs(centre[0])).toBe(180);
    expect(centre[1]).toBe(11);
  });

  it('has nothing to say about an empty or missing shape', () => {
    expect(boxCentre(null)).toBeNull();
    expect(boxCentre({ type: 'Polygon', coordinates: [] })).toBeNull();
  });
});

describe('pointsOf', () => {
  it('keeps the properties and skips shapes without a position', () => {
    const data: SiteCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: square(0, 0, 4, 4), properties: { n: 'Fort Example' } },
        { type: 'Feature', geometry: null, properties: { n: 'Nowhere' } },
      ],
    };
    const points = pointsOf(data);
    expect(points.features).toHaveLength(1);
    expect(points.features[0]!.geometry).toEqual({ type: 'Point', coordinates: [2, 2] });
    expect(points.features[0]!.properties).toEqual({ n: 'Fort Example' });
  });
});
