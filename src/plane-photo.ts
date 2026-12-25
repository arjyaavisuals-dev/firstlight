// A photo of the very aircraft being followed, from Planespotters.net's free photo API. Their terms:
// the browser loads the picture from the address given, unchanged; the photographer is credited
// beside it; the picture links to its page; and nothing is stored.

export type PlanePhoto = { src: string; link: string; photographer: string };

const API = 'https://api.planespotters.net/pub/photos/hex/';

const isWeb = (v: unknown): v is string => typeof v === 'string' && v.startsWith('https://');

/** The first usable photo in an API answer, or null. */
export function parsePhoto(body: unknown): PlanePhoto | null {
  const photo = (body as { photos?: unknown[] } | null)?.photos?.[0] as
    | { thumbnail_large?: { src?: unknown }; thumbnail?: { src?: unknown }; link?: unknown; photographer?: unknown }
    | undefined;
  const src = photo?.thumbnail_large?.src ?? photo?.thumbnail?.src;
  const link = photo?.link;
  const photographer = photo?.photographer;
  if (!isWeb(src) || !isWeb(link) || typeof photographer !== 'string' || !photographer) return null;
  return { src, link, photographer };
}

/** Answers for this visit only, so one plane is asked about once. */
const asked = new Map<string, Promise<PlanePhoto | null>>();

export function findPhoto(hex: string): Promise<PlanePhoto | null> {
  // Feeds mark non-ICAO addresses with "~": there is nothing to look up for those.
  if (!/^[0-9A-F]{6}$/i.test(hex)) return Promise.resolve(null);
  const key = hex.toUpperCase();
  let answer = asked.get(key);
  if (!answer) {
    answer = fetch(API + key, { signal: AbortSignal.timeout(10_000) })
      .then(async res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return parsePhoto(await res.json());
      })
      .catch(() => {
        asked.delete(key); // a failure may be tried again
        return null;
      });
    asked.set(key, answer);
  }
  return answer;
}
