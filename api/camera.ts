// One function for the camera image and camera stream proxies, so the project stays
// within Vercel's Hobby limit of 12 functions. vercel.json rewrites /api/camera-image and
// /api/camera-stream here with ?kind=; the handlers live in the _ files.
import { GET as image } from './_camera-image.js';
import { GET as stream } from './_camera-stream.js';

export async function GET(request: Request) {
  const url = new URL(request.url, 'http://localhost');
  const kind = url.searchParams.get('kind') ?? url.pathname.split('/').pop()?.replace('camera-', '');
  if (kind === 'image') return image(request);
  if (kind === 'stream') return stream(request);
  return new Response('Unknown camera request', { status: 404 });
}
