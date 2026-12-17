// One snapshot from an NYC DOT camera, fetched server-side. The city's server
// does not reliably answer a browser on another site or in another country, so
// the video panel asks here instead. Only takes a camera id, so it cannot be
// pointed at any other address.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 3 * 1024 * 1024;

const fail = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: Request) {
  const id = new URL(request.url, 'http://localhost').searchParams.get('id') ?? '';
  if (!UUID.test(id)) return fail(400, 'Bad camera id');
  try {
    const res = await fetch(`https://webcams.nyctmc.org/api/cameras/${id}/image`, {
      signal: AbortSignal.timeout(12_000),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`NYC DOT ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (!/^image\/(jpeg|png)\b/i.test(type)) throw new Error(`NYC DOT sent ${type || 'no content type'}`);
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) throw new Error(`NYC DOT sent ${bytes.byteLength} bytes`);
    return new Response(bytes, {
      headers: {
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=2, s-maxage=3',
      },
    });
  } catch (e) {
    console.warn('[camera-image]', id, e);
    return fail(502, 'Snapshot unavailable');
  }
}
