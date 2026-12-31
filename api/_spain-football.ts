// La Liga and Champions League matches from football-data.org for the stadiums in Spain
// (src/spain-football.ts). The key is the viewer's own (X-Football-Token) or FOOTBALL_DATA_TOKEN.
// The free plan delays scores.

export type Match = { id: number; competition: string; utc: string; status: string; home: string; away: string; homeCode: string; awayCode: string; homeCrest: string; awayCrest: string; homeGoals: number | null; awayGoals: number | null };

const CACHE_MS = 60_000;
/** One answer per key, so one viewer's key is never used to answer another. */
const cache = new Map<string, { at: number; items: Match[] }>();

class Upstream extends Error {
  constructor(readonly status: number) {
    super(`football-data.org ${status}`);
  }
}

/** The site's own key. Read this way because the app's type check, which sees this file, has no Node types. */
const siteKey = () => (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.FOOTBALL_DATA_TOKEN?.trim();

/* eslint-disable @typescript-eslint/no-explicit-any */
async function competition(code: string, key: string): Promise<Match[]> {
  const res = await fetch(`https://api.football-data.org/v4/competitions/${code}/matches`, { headers: { 'X-Auth-Token': key }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Upstream(res.status);
  const body = (await res.json()) as any;
  // Matches still to come or in play, and those of the last few hours.
  const since = Date.now() - 4 * 60 * 60 * 1000;
  return (body.matches ?? [])
    .filter((m: any) => Date.parse(m.utcDate) > since || m.status === 'IN_PLAY' || m.status === 'PAUSED')
    .map((m: any) => ({
      id: m.id,
      competition: body.competition?.name ?? code,
      utc: m.utcDate,
      status: m.status,
      home: m.homeTeam?.name ?? 'To be decided',
      away: m.awayTeam?.name ?? 'To be decided',
      homeCode: m.homeTeam?.tla ?? '',
      awayCode: m.awayTeam?.tla ?? '',
      homeCrest: m.homeTeam?.crest ?? '',
      awayCrest: m.awayTeam?.crest ?? '',
      homeGoals: m.score?.fullTime?.home ?? null,
      awayGoals: m.score?.fullTime?.away ?? null,
    }));
}

export async function football(request: Request): Promise<Response> {
  const own = request.headers.get('x-football-token')?.trim() ?? '';
  const none = { 'Cache-Control': 'private, no-store' };
  if (own && !/^[A-Za-z0-9]{16,64}$/.test(own)) return Response.json({ error: 'bad-key' }, { status: 401, headers: none });
  const key = own || siteKey();
  if (!key) return Response.json({ error: 'no-key' }, { status: 503, headers: none });

  let answer = cache.get(key);
  if (!answer || Date.now() - answer.at > CACHE_MS) {
    const [league, europe] = await Promise.allSettled([competition('PD', key), competition('CL', key)]);
    if (league.status === 'rejected') {
      const status = league.reason instanceof Upstream ? league.reason.status : 502;
      console.warn('[spain-football]', String(league.reason));
      if (status === 400 || status === 401 || status === 403) return Response.json({ error: 'bad-key' }, { status: 401, headers: none });
      if (!answer) return Response.json({ error: 'unavailable' }, { status: status === 429 ? 429 : 502, headers: none });
    } else {
      answer = { at: Date.now(), items: [...league.value, ...(europe.status === 'fulfilled' ? europe.value : [])] };
      if (cache.size >= 50) cache.clear();
      cache.set(key, answer);
    }
  }
  return Response.json(answer, { headers: own ? none : { 'Cache-Control': 'public, s-maxage=60' } });
}
