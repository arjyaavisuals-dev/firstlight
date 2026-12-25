import { describe, expect, it } from 'vitest';
import { boxFrom, groupDays, parseScenes, searchUrl, snapshotUrl, tileUrls, type Box } from './imagery-catalog';

const box: Box = { west: 91, south: 26, east: 92, north: 27 };

describe('imagery catalog', () => {
  it('orders the corners of a box', () => {
    expect(boxFrom([92, 27], [91, 26])).toEqual({ box });
    expect(boxFrom([451, 26], [452, 27])).toEqual({ box });
  });

  it('refuses an area that is too large, empty or across the date line', () => {
    expect(boxFrom([0, 0], [20, 20])).toHaveProperty('error');
    expect(boxFrom([1, 1], [1, 1])).toHaveProperty('error');
    expect(boxFrom([179, 0], [-179, 1])).toHaveProperty('error');
  });

  it('searches from the first day of the window', () => {
    const url = searchUrl('S30', box, 30, Date.parse('2026-12-25T08:00:00Z'));
    expect(url).toContain('temporal=2026-11-26T00:00:00Z,2026-12-25T08:00:00.000Z');
    expect(url).toContain('bounding_box=91,26,92,27');
  });

  it('groups scenes by day with their mean cloud, newest first', () => {
    const item = (start: string, cloud?: string) => ({
      umm: {
        TemporalExtent: { RangeDateTime: { BeginningDateTime: start } },
        AdditionalAttributes: cloud === undefined ? [] : [{ Name: 'CLOUD_COVERAGE', Values: [cloud] }],
      },
    });
    const scenes = parseScenes(
      { items: [item('2026-12-01T04:00:00Z', '10'), item('2026-12-01T04:01:00Z', '30'), item('2026-12-20T04:00:00Z'), {}] },
      'S30',
    );
    expect(groupDays(scenes)).toEqual([
      { source: 'S30', day: '2026-12-20', cloud: null },
      { source: 'S30', day: '2026-12-01', cloud: 20 },
    ]);
  });

  it('builds tile and picture addresses', () => {
    expect(tileUrls('L30', '2026-12-01')[0]).toContain('HLS_L30_Nadir_BRDF_Adjusted_Reflectance/default/2026-12-01/');
    expect(snapshotUrl('S30', '2026-12-01', box, 256)).toContain('BBOX=26.00000,91.00000,27.00000,92.00000');
  });
});
