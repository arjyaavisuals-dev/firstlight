// The latest still from an Australian station webcam. Every picture has its own timestamped file
// name, so the station's page is read to find it, then the picture is passed on. Takes only a
// station name from the list below and fetches only antarctica.gov.au, so it cannot be pointed
// anywhere else.

const SITE = 'https://www.antarctica.gov.au';
const PAGES: Record<string, string[]> = {
  casey: [`${SITE}/antarctic-operations/webcams/casey/`],
  davis: [`${SITE}/living-and-working/webcams/davis/`, `${SITE}/antarctic-operations/webcams/davis/`],
  mawson: [`${SITE}/antarctic-operations/webcams/mawson/`],
};
const MAX_BYTES = 3 * 1024 * 1024;

const fail = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

/** The newest picture of a station named in the page. */
export function latestImage(html: string, station: string): string | undefined {
  const pattern = new RegExp(`https://images\\.antarctica\\.gov\\.au/webcams/${station}/\\d{4}/\\d{2}/\\d{2}/[A-Z]\\d{10}[a-z]?\\.jpg`, 'g');
  return html.match(pattern)?.sort().pop();
}

/** When it was taken: the file name is YYMMDDHHMM in UTC. */
export function takenAt(url: string): string | undefined {
  const m = /[A-Z](\d{2})(\d{2})(\d{2})(\d{2})(\d{2})[a-z]?\.jpg$/.exec(url);
  return m ? `20${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z` : undefined;
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: 'no-store', headers: { 'User-Agent': 'firstlight' } });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res;
}

export async function GET(request: Request) {
  const station = new URL(request.url, 'http://localhost').searchParams.get('station') ?? '';
  if (!Object.hasOwn(PAGES, station)) return fail(400, 'Unknown station');
  try {
    let image: string | undefined;
    for (const page of PAGES[station]!) {
      try {
        image = latestImage(await (await get(page)).text(), station);
      } catch (e) {
        console.warn('[antarctica-cam]', page, e);
      }
      if (image) break;
    }
    if (!image) throw new Error('no picture on the page');
    const res = await get(image);
    const type = res.headers.get('content-type') ?? '';
    if (!/^image\/jpeg\b/i.test(type)) throw new Error(`sent ${type || 'no content type'}`);
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) throw new Error(`sent ${bytes.byteLength} bytes`);
    const taken = takenAt(image);
    return new Response(bytes, {
      headers: {
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=30, s-maxage=60',
        ...(taken ? { 'X-Observed-At': taken } : {}),
      },
    });
  } catch (e) {
    console.warn('[antarctica-cam]', station, e);
    return fail(502, 'Snapshot unavailable');
  }
}
