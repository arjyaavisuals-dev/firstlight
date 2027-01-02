import { describe, expect, it } from 'vitest';
import { GET, latestImage, takenAt } from './_antarctica-cam';
import { ANTARCTICA_CAMERAS, inSeason } from '../src/cctv/antarctica';

const base = 'https://images.antarctica.gov.au/webcams/casey/2027/01/02';

describe('Antarctica webcams', () => {
  it('takes the newest picture of the asked station only', () => {
    const html = `<img src="${base}/C2701020954s.jpg"><img src="${base}/C2701021054s.jpg"><img src="https://example.com/x.jpg">`;
    expect(latestImage(html, 'casey')).toBe(`${base}/C2701021054s.jpg`);
    expect(latestImage(html, 'davis')).toBeUndefined();
  });

  it('reads the UTC time from the file name', () => {
    expect(takenAt(`${base}/C2701021054s.jpg`)).toBe('2027-01-02T10:54:00Z');
  });

  it('refuses a station that is not listed', async () => {
    for (const station of ['', 'toString', 'https://example.com'])
      expect((await GET(new Request(`http://x/api/camera?station=${encodeURIComponent(station)}`))).status).toBe(400);
  });

  it('handles a season that runs over New Year', () => {
    const window = { from: 10, to: 2, label: '' };
    expect(inSeason(window, new Date('2027-01-02T00:00:00Z'))).toBe(true);
    expect(inSeason(window, new Date('2027-06-02T00:00:00Z'))).toBe(false);
  });

  it('gives every camera its own id, position and source page', () => {
    const count = ANTARCTICA_CAMERAS.length;
    expect(new Set(ANTARCTICA_CAMERAS.map(c => c.id)).size).toBe(count);
    expect(new Set(ANTARCTICA_CAMERAS.map(c => `${c.lat},${c.lng}`)).size).toBe(count);
    expect(ANTARCTICA_CAMERAS.every(c => c.sourcePageUrl.startsWith('https://') && c.refreshSeconds >= 30)).toBe(true);
  });
});
