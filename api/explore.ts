// One function for the Cyclones, World radio, Sat passes, Weather, Muni, Satellites and Spain's live feeds and the voice assistant's Cloudflare relay, so the project stays
// within Vercel's Hobby limit of 12 functions. vercel.json rewrites /api/cyclones,
// /api/radio, /api/passes, /api/weather, /api/muni, /api/satellites, /api/spain-trains, /api/spain-roads and /api/spain-football here with ?layer=; the handlers live in the _ files.
// /api/aurora and /api/icebergs come here the same way.
import { GET as aurora } from './_aurora.js';
import { GET as cyclones } from './_cyclones.js';
import { GET as icebergs } from './_icebergs.js';
import { GET as muni } from './_muni.js';
import { GET as radio } from './_radio.js';
import { GET as satellites } from './_satellites.js';
import { GET as weather } from './_weather.js';
import { voiceCf } from './_voice-cf.js';
import { football } from './_spain-football.js';
import { roads, trains } from './_spain-live.js';
import { madridTraffic } from './_madrid-traffic.js';

async function route(request: Request) {
  const url = new URL(request.url, 'http://localhost');
  // The rewrite adds ?layer=; the path itself also names the layer if it was dropped.
  const layer = url.searchParams.get('layer') ?? url.pathname.split('/').pop();
  if (layer === 'aurora') return aurora();
  if (layer === 'cyclones') return cyclones();
  if (layer === 'icebergs') return icebergs();
  if (layer === 'radio') return radio();
  if (layer === 'muni') return muni();
  if (layer === 'spain-trains') return trains();
  if (layer === 'spain-roads') return roads();
  if (layer === 'spain-football') return football(request);
  if (layer === 'madrid-traffic') return madridTraffic();
  if (layer === 'weather') return weather(request);
  if (layer === 'satellites') return satellites(request);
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

/** Only the voice relay takes a POST. */
export async function POST(request: Request) {
  const url = new URL(request.url, 'http://localhost');
  const layer = url.searchParams.get('layer') ?? url.pathname.split('/').pop();
  if (layer !== 'voice-cf') return Response.json({ error: 'Unknown layer' }, { status: 404 });
  try {
    return await voiceCf(request);
  } catch (e) {
    console.warn('[explore] voice', e instanceof Error ? e.name : 'error');
    return Response.json({ error: 'Cloudflare could not be reached' }, { status: 502 });
  }
}
