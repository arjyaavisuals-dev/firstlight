// La Liga stadiums on the map of Spain, each with its club's next match, and the score beside the
// stadium while a match is on there (api/_spain-football.ts). Clubs are those of 2026/27.
import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import './spain-football.css';
import type { Match } from '../api/_spain-football';
import { inSpain } from './spain';
import { userKey } from './user-keys';

const MIN_ZOOM = 4.5;
const POLL_MS = 60_000;

type Club = { code: string; name: string; match: RegExp; stadium: string; at: [number, number]; colours: [string, string] };
const club = (code: string, name: string, match: RegExp, stadium: string, lat: number, lng: number, fill: string, text: string): Club => ({ code, name, match, stadium, at: [lng, lat], colours: [fill, text] });

// Names are matched with accents removed and in lower case.
const CLUBS: Club[] = [
  club('RMA', 'Real Madrid', /real madrid/, 'Santiago Bernab\u00e9u', 40.4531, -3.6883, '#ffffff', '#1b2a5c'),
  club('BAR', 'Barcelona', /^fc barcelona/, 'Spotify Camp Nou', 41.3809, 2.1228, '#a50044', '#ffed02'),
  club('ATM', 'Atl\u00e9tico Madrid', /atletico.*madrid/, 'Metropolitano', 40.4362, -3.5995, '#cb3524', '#ffffff'),
  club('ATH', 'Athletic Club', /^athletic/, 'San Mam\u00e9s', 43.2642, -2.9494, '#ee2523', '#ffffff'),
  club('BET', 'Real Betis', /betis/, 'La Cartuja', 37.4172, -6.0046, '#00954c', '#ffffff'),
  club('SEV', 'Sevilla', /sevilla/, 'Ram\u00f3n S\u00e1nchez-Pizju\u00e1n', 37.384, -5.9705, '#d40f14', '#ffffff'),
  club('VAL', 'Valencia', /valencia/, 'Mestalla', 39.4746, -0.3583, '#f18e00', '#111111'),
  club('VIL', 'Villarreal', /villarreal/, 'Estadio de la Cer\u00e1mica', 39.9441, -0.1036, '#ffe667', '#005187'),
  club('RSO', 'Real Sociedad', /real sociedad/, 'Anoeta', 43.3014, -1.9737, '#0067b1', '#ffffff'),
  club('CEL', 'Celta Vigo', /celta/, 'Bala\u00eddos', 42.2118, -8.7397, '#8ac3ee', '#10233f'),
  club('OSA', 'Osasuna', /osasuna/, 'El Sadar', 42.7967, -1.637, '#0a346f', '#ffffff'),
  club('RAY', 'Rayo Vallecano', /rayo/, 'Vallecas', 40.3919, -3.6587, '#ffffff', '#e53027'),
  club('GET', 'Getafe', /getafe/, 'Coliseum', 40.3257, -3.7148, '#005999', '#ffffff'),
  club('ESP', 'Espanyol', /espanyol/, 'RCDE Stadium', 41.3478, 2.0756, '#007fc8', '#ffffff'),
  club('ALA', 'Alav\u00e9s', /alaves/, 'Mendizorrotza', 42.8371, -2.688, '#0761af', '#ffffff'),
  club('ELC', 'Elche', /elche/, 'Mart\u00ednez Valero', 38.2672, -0.6633, '#05642c', '#ffffff'),
  club('LEV', 'Levante', /levante/, 'Ciutat de Val\u00e8ncia', 39.4946, -0.3643, '#005ca5', '#ffd100'),
  club('MCF', 'M\u00e1laga', /malaga/, 'La Rosaleda', 36.734, -4.4265, '#77bbff', '#10233f'),
  club('DEP', 'Deportivo', /coruna/, 'Riazor', 43.3687, -8.4174, '#0a5cb8', '#ffffff'),
  club('RAC', 'Racing Santander', /racing.*santander/, 'El Sardinero', 43.4764, -3.7933, '#008c45', '#ffffff'),
];

const plain = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const isLive = (m: Match) => m.status === 'IN_PLAY' || m.status === 'PAUSED';
const toCome = (m: Match) => m.status === 'SCHEDULED' || m.status === 'TIMED';
const score = (m: Match) => `${m.homeCode} ${m.homeGoals ?? 0}\u2013${m.awayGoals ?? 0} ${m.awayCode}`;
const when = (utc: string) => new Date(utc).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });

function countdown(utc: string): string {
  const minutes = Math.round((Date.parse(utc) - Date.now()) / 60_000);
  if (minutes <= 0) return 'Kickoff due';
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  return `In ${d ? `${d}d ` : ''}${d || h ? `${h}h ` : ''}${minutes % 60}m`;
}

export function addSpainFootball(map: MapLibreMap): void {
  let shown = false;
  let matches: Match[] = [];
  let problem = 'Loading matches\u2026';
  let asked = 0;
  let loading = false;
  /** No key, or a refused one: asking again is no use until the settings change, which reloads. */
  let stopped = false;
  let popup: maplibregl.Popup | null = null;

  const matchesOf = (c: Club) => matches.filter(m => c.match.test(plain(m.home)) || c.match.test(plain(m.away))).sort((a, b) => Date.parse(a.utc) - Date.parse(b.utc));

  function details(c: Club): HTMLElement {
    const box = document.createElement('div');
    const line = (text: string, tag = 'div') => {
      const el = document.createElement(tag);
      el.textContent = text;
      box.append(el);
    };
    line(c.name, 'strong');
    line(c.stadium);
    const own = matchesOf(c);
    const live = own.find(isLive);
    const next = own.find(m => toCome(m) && Date.parse(m.utc) > Date.now() - 3 * 60 * 60 * 1000);
    const done = own.filter(m => m.status === 'FINISHED').pop();
    if (live) {
      line(`${live.status === 'PAUSED' ? 'HALF-TIME' : 'LIVE'} \u00b7 ${score(live)}`);
      line(`${live.competition} \u00b7 score may be delayed`);
    } else {
      if (done) line(`Full time \u00b7 ${score(done)}`);
      if (next) {
        line(`Next: ${c.match.test(plain(next.home)) ? `${next.away} (home)` : `${next.home} (away)`}`);
        line(when(next.utc));
        line(`${countdown(next.utc)} \u00b7 ${next.competition}`);
      } else line(problem || 'No match scheduled yet');
    }
    return box;
  }

  const markers = CLUBS.map(c => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'stadium-marker';
    element.setAttribute('aria-label', `${c.name}, ${c.stadium}`);
    const badge = document.createElement('span');
    badge.className = 'stadium-badge';
    badge.textContent = c.code;
    badge.style.background = c.colours[0];
    badge.style.color = c.colours[1];
    const pill = document.createElement('span');
    pill.className = 'stadium-pill';
    element.append(badge, pill);
    const marker = new maplibregl.Marker({ element }).setLngLat(c.at);
    element.addEventListener('click', event => {
      event.stopPropagation();
      popup?.remove();
      popup = new maplibregl.Popup({ className: 'spain-popup', closeButton: false, offset: 18 }).setLngLat(c.at).setDOMContent(details(c)).addTo(map);
    });
    return { club: c, marker, element, pill };
  });

  /** The pill beside a stadium: the score while a match is on there, or the kickoff time on the day. */
  function paint(): void {
    for (const { club: c, element, pill } of markers) {
      const home = matches.filter(m => c.match.test(plain(m.home)));
      const live = home.find(isLive);
      const today = home.find(m => toCome(m) && new Date(m.utc).toDateString() === new Date().toDateString());
      element.dataset.state = live ? 'live' : today ? 'today' : '';
      pill.textContent = live
        ? `${score(live)} \u00b7 ${live.status === 'PAUSED' ? 'HT' : 'LIVE'}`
        : today
          ? new Date(today.utc).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
          : '';
    }
  }

  async function load(): Promise<void> {
    if (!shown || document.hidden || stopped || loading || Date.now() - asked < POLL_MS - 1000) return;
    loading = true;
    asked = Date.now();
    try {
      const own = userKey('football');
      const res = await fetch('/api/spain-football', { headers: own ? { 'X-Football-Token': own } : {}, signal: AbortSignal.timeout(30_000) });
      if (res.status === 503 || res.status === 401) {
        stopped = true;
        problem = res.status === 503 ? 'Add a football-data.org key in settings (beside Visual Presets)' : 'The football key was refused. Check it in settings';
      } else {
        if (!res.ok) throw new Error(String(res.status));
        const answer = (await res.json()) as { items: Match[] };
        if (!Array.isArray(answer.items)) throw new Error('not a list');
        matches = answer.items;
        problem = '';
      }
    } catch (e) {
      console.warn('[spain-football]', e);
      // A score that can no longer be checked is not left up as live.
      matches = matches.filter(m => !isLive(m));
      problem = 'Match feed unavailable';
    }
    loading = false;
    paint();
  }

  function update(): void {
    const { lng, lat } = map.getCenter().wrap();
    const next = map.getZoom() >= MIN_ZOOM && inSpain(lng, lat);
    if (next === shown) return;
    shown = next;
    for (const { marker } of markers) {
      if (shown) marker.addTo(map);
      else marker.remove();
    }
    if (!shown) popup?.remove();
    void load();
  }

  map.on('moveend', update);
  window.setInterval(() => void load(), 5000);
}
