// The US National Ice Center's table of named Antarctic icebergs (keyless, updated weekly),
// for the Icebergs layer. Served by api/explore.ts as /api/icebergs.
// The leading underscore keeps Vercel from publishing this file as a function.
const SITE = 'https://usicecenter.gov';
const PRODUCT_PAGE = `${SITE}/Products/AntarcIcebergs`;

export type Iceberg = { name: string; lengthNm: number | null; widthNm: number | null; lat: number; lng: number; remarks: string; updated: string };

/** Comma-separated text as rows of cells. A quote opens a quoted cell only at its start, as
    coordinates in degrees, minutes and seconds carry quote marks of their own. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      rows[rows.length - 1].push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      rows[rows.length - 1].push(cell.trim());
      rows.push([]);
      cell = '';
    } else if (ch !== '\r') cell += ch;
  }
  rows[rows.length - 1].push(cell.trim());
  return rows.filter(r => r.some(Boolean));
}

/** Decimal degrees, or degrees, minutes and seconds with N, S, E or W. */
export function degrees(words: string): number {
  const parts = words.match(/\d+(\.\d+)?/g)?.map(Number);
  if (!parts) return NaN;
  const value = parts[0] + (parts[1] ?? 0) / 60 + (parts[2] ?? 0) / 3600;
  return /^\s*-|[SW]\s*$/i.test(words) ? -value : value;
}

export function parseIcebergs(text: string): Iceberg[] {
  const [head, ...rows] = csvRows(text.replace(/^\uFEFF/, ''));
  if (!head) return [];
  const column = (pattern: RegExp) => head.findIndex(h => pattern.test(h));
  const at = {
    name: column(/iceberg/i),
    length: column(/length/i),
    width: column(/width/i),
    lat: column(/^lat/i),
    lng: column(/^lon/i),
    remarks: column(/remark/i),
    updated: column(/update|date/i),
  };
  if (at.name < 0 || at.lat < 0 || at.lng < 0) return [];
  const size = (v: string | undefined) => (v && Number.isFinite(Number(v)) ? Number(v) : null);
  return rows.flatMap(r => {
    const lat = degrees(r[at.lat] ?? '');
    const lng = degrees(r[at.lng] ?? '');
    const name = r[at.name] ?? '';
    // Antarctic bergs drift north, but never out of the Southern Hemisphere's cold seas.
    if (!name || !(lat >= -90 && lat <= -30) || !(lng >= -180 && lng <= 180)) return [];
    return [{ name, lengthNm: size(r[at.length]), widthNm: size(r[at.width]), lat, lng, remarks: r[at.remarks] ?? '', updated: r[at.updated] ?? '' }];
  });
}

async function text(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': 'FirstLight (github.com/arjyaavisuals-dev/firstlight)' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`USNIC ${res.status}`);
  return res.text();
}

export async function GET(): Promise<Response> {
  try {
    // The product page links its current PDF, CSV and shapefile; the CSV is the one that reads as a table.
    const links = [...new Set((await text(PRODUCT_PAGE)).match(/\/File\/DownloadCurrent\?pId=\d+/g) ?? [])];
    for (const link of links.slice(0, 5)) {
      const icebergs = parseIcebergs(await text(SITE + link));
      if (icebergs.length) return Response.json({ icebergs }, { headers: { 'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=86400' } });
    }
    throw new Error(`no iceberg table among ${links.length} downloads`);
  } catch (e) {
    console.warn('[icebergs]', e);
    return Response.json({ error: 'Iceberg data unavailable' }, { status: 502 });
  }
}
