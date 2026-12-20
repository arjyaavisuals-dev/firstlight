// One function for the Cyclones, World radio and Sat passes feeds, so the project stays
// within Vercel's Hobby limit of 12 functions. vercel.json rewrites /api/cyclones,
// /api/radio and /api/passes here with ?layer=; the handlers live in the _ files.
import { GET as cyclones } from './_cyclones';
import { GET as passes } from './_passes-route';
import { GET as radio } from './_radio';

export async function GET(request: Request) {
  const layer = new URL(request.url).searchParams.get('layer');
  if (layer === 'cyclones') return cyclones();
  if (layer === 'radio') return radio();
  if (layer === 'passes') return passes(request);
  return Response.json({ error: 'Unknown layer' }, { status: 404 });
}
