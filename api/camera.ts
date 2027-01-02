// One function for the camera image and stream proxies, Spain's camera list and the Antarctic stills, so the project stays
// within Vercel's Hobby limit of 12 functions. vercel.json rewrites /api/camera-image and
// /api/camera-stream and /api/cameras-spain here with ?kind=; the handlers live in the _ files.
import { GET as spain } from './_cameras-spain.js';
import { GET as antarctica } from './_antarctica-cam.js';
import { GET as image } from './_camera-image.js';
import { GET as stream } from './_camera-stream.js';

export async function GET(request: Request) {
  const url = new URL(request.url, 'http://localhost');
  const kind = url.searchParams.get('kind') ?? url.pathname.split('/').pop()?.replace('camera-', '');
  if (kind === 'antarctica') return antarctica(request);
  if (kind === 'image') return image(request);
  if (kind === 'stream') return stream(request);
  if (kind === 'spain') return spain();
  return new Response('Unknown camera request', { status: 404 });
}
