// One function for the Cyclones, World radio and Sat passes feeds, so the project stays
// within Vercel's Hobby limit of 12 functions. vercel.json rewrites /api/cyclones,
// /api/radio and /api/passes here with ?layer=; the handlers live in the _ files.
import { GET as cyclones } from './_cyclones.js';
import { GET as radio } from './_radio.js';

async function route(request: Request) {
  const url = new URL(request.url, 'http://localhost');
  // The rewrite adds ?layer=; the path itself also names the layer if it was dropped.
  const layer = url.searchParams.get('layer') ?? url.pathname.split('/').pop();
  if (layer === 'cyclones') return cyclones();
  if (layer === 'radio') return radio();
  if (layer === 'passes') {
    // Loaded only here, so a problem with satellite.js cannot take the other two layers down.
    const { GET: passes } = await import('./_passes-route.js');
    return passes(request);
  }
  return Response.json({ error: 'Unknown layer' }, { status: 404 });
}

export async function GET(request: Request) {
  try {
    return await route(request);
  } catch (e) {
    console.warn('[explore]', e);
    return Response.json({ error: 'Layer failed', detail: String(e) }, { status: 500 });
  }
}
