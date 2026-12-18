// Where a Seoul camera's live stream is right now. Seoul's camera list (see
// cameras.ts) names every camera but not its stream: the city's own map asks
// for that when a camera is opened. This asks the same question, checks the
// answer is a stream on the city's or the police's servers, and redirects the
// player there. hls.js follows a redirect and resolves the playlist's segments
// against the address it ended at; the streams answer Access-Control-Allow-Origin: *.
// One lookup per camera per half hour; the rest answer from memory. Ported from Aegis Martin.
//
//   /api/camera-stream?src=seoul&cam=113  ->  302 to the live HLS playlist

const INFO = 'https://topis.seoul.go.kr/map/selectCctvInfo.do';
const UA = 'Mozilla/5.0 (compatible; FirstLight/1.0)';
const FOUND_TTL_MS = 30 * 60_000;
const FAILED_TTL_MS = 60_000;
const MAX_ENTRIES = 2000;
/** The city's server, or the Seoul police's. Anything else is refused, so this cannot be pointed elsewhere. */
const SEOUL_STREAM = /^https:\/\/(?:topiscctv\d+\.eseoul\.go\.kr|strm\d+\.spatic\.go\.kr(?::443)?)\/[\w./-]+\/playlist\.m3u8$/;

const cache = new Map<string, { until: number; stream: string | null }>();

/** TOPIS's answer for one camera, or null if it is not that camera's own stream. */
function locate(body: string, cam: string): string | null {
  let rows: unknown;
  try {
    rows = (JSON.parse(body) as { rows?: unknown } | null)?.rows;
  } catch {
    return null;
  }
  if (!Array.isArray(rows)) return null;
  const row = rows.find(r => String(r?.cctvId ?? '') === cam);
  const stream = String(row?.hlsUrl ?? '').trim();
  return SEOUL_STREAM.test(stream) ? stream : null;
}

async function lookup(cam: string): Promise<string | null> {
  const hit = cache.get(cam);
  if (hit && Date.now() < hit.until) return hit.stream;
  let stream: string | null = null;
  try {
    const res = await fetch(INFO, {
      method: 'POST',
      // HP is the source code the centre's own web map asks with.
      body: `camId=${cam}&cctvSourceCd=HP`,
      headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
    if (res.ok) stream = locate(await res.text(), cam);
  } catch {
    // Unreachable: answer 404 for now, and ask again in a minute.
  }
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(cam, { until: Date.now() + (stream ? FOUND_TTL_MS : FAILED_TTL_MS), stream });
  return stream;
}

export async function GET(request: Request) {
  const params = new URL(request.url, 'http://localhost').searchParams;
  const cam = params.get('cam') ?? '';
  if (params.get('src') !== 'seoul' || !/^\d{1,6}$/.test(cam)) {
    return Response.json({ error: 'unknown camera' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  const stream = await lookup(cam);
  if (!stream) return Response.json({ error: 'camera unavailable' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  // Short, so a camera the city moves again is followed within a minute.
  return new Response(null, { status: 302, headers: { Location: stream, 'Cache-Control': 'private, max-age=60' } });
}
