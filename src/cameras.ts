// The Traffic cameras layer: public cameras from Nevada DOT, Caltrans (San
// Francisco), NYC DOT (Manhattan), Seoul TOPIS, Daegu and other Korean cities, and nadmorski24.pl (Poland) as icons on the globe, and a video panel for the one you click. The
// list comes from api/cameras.ts. Video plays straight from the agency's HLS
// servers; a camera without a working stream falls back to its JPEG snapshot,
// refreshed every few seconds. The panel is a chamfered HUD card (styles in cameras.css).
// The Antarctic station stills (./cctv/antarctica) share the map layer and panel, with their own switch.
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import './cameras.css';
import { createCameraPreviews } from './camera-previews';
import { ICON, ICON_RATIO, ICON_SELECTED, iconImages } from './camera-icon';
import { ANTARCTICA_CAMERAS, inSeason, type AntarcticaCamera } from './cctv/antarctica';
import type { SignalState } from './temperature-legend';

type Camera = { id: number; agency: string; tz?: string; name: string; road: string; lat: number; lng: number; image?: string; video?: string; embed?: string; code?: string; polar?: AntarcticaCamera };

const POLAND_ID = 6_000_000_000;

/** Who to credit on a camera's card, and where the name links to. This is the only place the
    agencies are credited, so keep any wording a licence asks for. */
const CREDITS: Record<string, [url: string, words?: string]> = {
  'Nevada DOT': ['https://www.nvroads.com'],
  Caltrans: ['https://cwwp2.dot.ca.gov'],
  'NYC DOT': ['https://webcams.nyctmc.org'],
  'Transport for London': ['https://tfl.gov.uk', 'Powered by TfL Open Data'],
  UDOT: ['https://prod-ut.ibi511.com'],
  ITD: ['https://511.idaho.gov'],
  ADOT: ['https://az511.gov'],
  'Alaska 511': ['https://511.alaska.gov'],
  WSDOT: ['https://wsdot.wa.gov'],
  'ODOT TripCheck': ['https://tripcheck.com'],
  'Montana 511': ['https://www.511mt.net'],
  NYSDOT: ['https://511ny.org'],
  MnDOT: ['https://511mn.org'],
  CDOT: ['https://www.cotrip.org'],
  'Seoul TOPIS': ['https://topis.seoul.go.kr'],
  'Daegu Metropolitan City': ['https://car.daegu.go.kr'],
  'Busan City': ['https://its.busan.go.kr'],
  'Sejong City': ['https://smart.sejong.go.kr'],
  'Ansan City': ['https://its.ansan.go.kr'],
  'Asan City': ['https://its.asan.go.kr'],
  'Chungju City': ['https://its.chungju.go.kr'],
  'Geoje City': ['https://its.geoje.go.kr'],
  'Yeosu City': ['https://its.yeosu.go.kr'],
  'Jecheon City': ['https://its.jecheon.go.kr'],
  'nadmorski24.pl': ['https://nadmorski24.pl'],
  DGT: ['https://www.dgt.es'],
  'Ayuntamiento de Madrid': ['https://informo.madrid.es'],
  Bizkaimove: ['https://www.bizkaimove.eus', 'Bizkaimove (Open Data Euskadi, CC BY 4.0)'],
  SkylineWebcams: ['https://www.skylinewebcams.com'],
};

/** "© agency", linked where we know its site. */
function creditFor(agency: string): Node {
  const [url, words] = CREDITS[agency] ?? [];
  const text = words ?? `\u00a9 ${agency}`;
  if (!url) return document.createTextNode(text);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = text;
  return a;
}

/** Poland's list, kept in Aegis Martin's own shape (./cctv/poland) and turned into this layer's cameras. */
async function polandCameras(): Promise<Camera[]> {
  const { fetchPolandCameras } = await import('./cctv/poland');
  return (await fetchPolandCameras()).map((c, i) => ({
    id: POLAND_ID + i,
    agency: c.source,
    tz: 'Europe/Warsaw',
    name: c.name,
    road: '',
    lat: c.lat,
    lng: c.lng,
    video: c.stream_type === 'hls' ? c.stream_url : undefined,
    embed: c.stream_type === 'iframe' ? c.stream_url : undefined,
    image: c.stream_type === 'mjpeg' || c.stream_type === 'jpg' ? c.stream_url ?? c.feed_url : c.feed_url,
    code: `PL ${c.id.replace(/^pl-/, '').toUpperCase()}`,
  }));
}

const ANTARCTICA_ID = 7_000_000_000;
const ANTARCTIC: Camera[] = ANTARCTICA_CAMERAS.map((c, i) => ({
  id: ANTARCTICA_ID + i,
  agency: c.agency,
  tz: 'UTC',
  name: c.name,
  road: c.station,
  lat: c.lat,
  lng: c.lng,
  image: c.feed_url,
  code: c.id,
  polar: c,
}));

const SOURCE = 'cameras';
const LAYERS = ['cameras-icon', 'cameras-selected'];
const REACH = 8;
const RETRY_MS = 30_000;
const SNAPSHOT_MS = 5_000;
const STREAM_TIMEOUT_MS = 25_000;
/** How long the opening boot sequence runs before its class comes off. */
const BOOT_MS = 1800;

const report = (state: SignalState, count?: number, key: 'cameras' | 'antarctica' = 'cameras') =>
  window.dispatchEvent(new CustomEvent('layer-status', { detail: { key, state, count } }));

function milesBetween(a: Camera, b: Camera): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 7917.6 * Math.asin(Math.sqrt(h));
}

const bust = (url: string) => `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`;

const utcStamp = (at: Date) => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/**
 * Polls an Antarctic still at the camera's own pace (never under 30 s), not at all in a hidden tab.
 * Our own proxy is fetched, to read when the picture was taken; the agencies' servers allow no
 * such request from another site, so their pictures load as plain images. Returns a stop function.
 */
function pollStill(
  cam: AntarcticaCamera,
  onPicture: (src: string, taken?: Date) => void,
  onFail: () => void,
): () => void {
  let timer = 0;
  let last = 0;
  let waiting = false;
  let stopped = false;
  let objectUrl = '';
  const every = Math.max(30, cam.refreshSeconds) * 1000;

  const load = async () => {
    if (stopped || waiting || !cam.feed_url) return;
    waiting = true;
    last = Date.now();
    const url = bust(cam.feed_url);
    try {
      if (url.startsWith('/')) {
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        if (stopped) return;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = URL.createObjectURL(blob);
        const taken = res.headers.get('X-Observed-At');
        onPicture(objectUrl, taken ? new Date(taken) : undefined);
      } else {
        const probe = new Image();
        probe.referrerPolicy = 'no-referrer';
        probe.src = url;
        await probe.decode();
        if (!stopped) onPicture(url);
      }
    } catch {
      if (!stopped) onFail();
    } finally {
      waiting = false;
    }
  };

  /** Waits out what is left of the interval, so coming back to the tab does not always refetch. */
  const schedule = () => {
    window.clearTimeout(timer);
    if (stopped || document.visibilityState === 'hidden') return;
    timer = window.setTimeout(() => void load().then(schedule), Math.max(0, last + every - Date.now()));
  };
  document.addEventListener('visibilitychange', schedule);
  schedule();

  return () => {
    stopped = true;
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', schedule);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  };
}

/**
 * Keeps one channel thumbnail alive. A camera with a stream plays it, muted and at its lowest
 * quality, so three of them cost little next to the main feed; one that only publishes stills
 * (or whose stream fails) shows its still, fetched again every few seconds. Returns a stop function.
 */
function liveThumb(cam: Camera, thumb: HTMLElement): () => void {
  let stopped = false;
  let teardown = () => {};

  if (cam.polar) {
    const pic = new Image();
    pic.alt = '';
    pic.referrerPolicy = 'no-referrer';
    const stop = pollStill(
      cam.polar,
      src => {
        pic.src = src;
        if (!pic.isConnected) thumb.append(pic);
      },
      () => pic.remove(),
    );
    return () => {
      stop();
      pic.remove();
    };
  }

  const stills = () => {
    if (!cam.image || stopped) return;
    const pic = new Image();
    pic.alt = '';
    pic.referrerPolicy = 'no-referrer';
    let waiting = false;
    const refresh = () => {
      // Never start a picture while one is still on its way, and not at all in a hidden tab.
      if (document.hidden || waiting || stopped) return;
      waiting = true;
      const probe = new Image();
      probe.referrerPolicy = 'no-referrer';
      probe.onload = () => {
        waiting = false;
        pic.src = probe.src;
        if (!pic.isConnected) thumb.append(pic);
      };
      probe.onerror = () => {
        waiting = false;
      };
      probe.src = bust(cam.image!);
    };
    const timer = window.setInterval(refresh, SNAPSHOT_MS);
    teardown = () => {
      window.clearInterval(timer);
      pic.remove();
    };
    refresh();
  };

  if (!cam.video) {
    stills();
    return () => {
      stopped = true;
      teardown();
    };
  }

  const url = cam.video;
  const video = document.createElement('video');
  video.muted = true;
  video.autoplay = true;
  video.playsInline = true;
  // Invisible until the first frame, so the hatch shows while it connects.
  video.style.opacity = '0';
  thumb.append(video);
  let destroy = () => {};
  const fallBack = () => {
    if (stopped) return;
    teardown();
    delete thumb.dataset.live;
    stills();
  };
  const timer = window.setTimeout(fallBack, STREAM_TIMEOUT_MS);
  const playing = () => {
    window.clearTimeout(timer);
    video.style.opacity = '1';
    thumb.dataset.live = 'true';
  };
  video.addEventListener('playing', playing);
  teardown = () => {
    window.clearTimeout(timer);
    video.removeEventListener('playing', playing);
    video.removeEventListener('error', fallBack);
    destroy();
    video.removeAttribute('src');
    video.load();
    video.remove();
  };

  import('hls.js')
    .then(({ default: Hls }) => {
      if (stopped) return;
      if (Hls.isSupported()) {
        const hls = new Hls({ enableWorker: false, startLevel: 0, capLevelToPlayerSize: true, maxBufferLength: 4, maxMaxBufferLength: 8 });
        destroy = () => hls.destroy();
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) fallBack();
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => void video.play().catch(() => {}));
        hls.loadSource(url);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.addEventListener('error', fallBack);
        video.src = url;
        void video.play().catch(() => {});
      } else fallBack();
    })
    .catch(fallBack);

  return () => {
    stopped = true;
    teardown();
  };
}

function createPanel(all: () => Camera[], select: (cam: Camera) => void, closed: () => void) {
  const el = document.createElement('aside');
  el.id = 'cam';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  // A floating UTC pill, then one chamfered glass card. The picture carries its own controls
  // (inside .cam-feed), so they survive full screen. Text inside the picture is on-screen
  // display, the way a recorder burns it in.
  el.innerHTML = `
    <div class="cam-laser" aria-hidden="true"></div>
    <div class="cam-utc hud-brk">
      <span class="cam-lamp" aria-hidden="true"></span>
      <span class="cam-utc-tag">UTC</span>
      <span data-k="utc" role="timer" aria-label="Universal time"></span>
    </div>
    <section class="cam-card">
      <div class="cam-sweep" aria-hidden="true"></div>
      <svg class="cam-frame" viewBox="0 0 460 612" preserveAspectRatio="none" aria-hidden="true">
        <polygon class="cam-frame-outer" points="18,2 442,2 458,18 458,594 442,610 18,610 2,594 2,18" stroke="#3c7c8e" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
        <polygon points="23,9 437,9 451,23 451,589 437,603 23,603 9,589 9,23" stroke="rgba(89, 169, 189, 0.34)" stroke-width="1" vector-effect="non-scaling-stroke"/>
        <polygon points="40,2 108,2 100,9 48,9" fill="rgba(60, 124, 142, 0.24)" stroke="#4e9cb0" stroke-width="0.9" vector-effect="non-scaling-stroke"/>
        <polygon points="352,2 420,2 412,9 360,9" fill="rgba(60, 124, 142, 0.24)" stroke="#4e9cb0" stroke-width="0.9" vector-effect="non-scaling-stroke"/>
        <polygon points="158,604 302,604 294,610 166,610" fill="#44b5c7" opacity="0.58"/>
        <polyline points="2,42 2,18 18,2 42,2" stroke="#4e9cb0" stroke-width="2" vector-effect="non-scaling-stroke"/>
        <polyline points="418,2 442,2 458,18 458,42" stroke="#4e9cb0" stroke-width="2" vector-effect="non-scaling-stroke"/>
        <polyline points="2,570 2,594 18,610 42,610" stroke="#4e9cb0" stroke-width="2" vector-effect="non-scaling-stroke"/>
        <polyline points="418,610 442,610 458,594 458,570" stroke="#4e9cb0" stroke-width="2" vector-effect="non-scaling-stroke"/>
      </svg>
      <div class="cam-flow">
        <header class="cam-top">
          <div class="cam-top-l">
            <span class="cam-id" data-k="cam"></span>
            <span class="cam-sys" data-k="kind"></span>
          </div>
          <span class="cam-status hud-brk" aria-live="polite"><span class="cam-lamp" aria-hidden="true"></span><span data-k="label"></span></span>
        </header>
        <div class="cam-feed">
          <div class="cam-view" aria-busy="true">
            <video muted playsinline autoplay hidden></video>
            <img alt="" referrerpolicy="no-referrer" hidden />
            <iframe title="Live embed" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen hidden></iframe>
            <div class="cam-bars" aria-hidden="true"></div>
            <div class="cam-scan" aria-hidden="true"></div>
            <div class="cam-grid" aria-hidden="true"></div>
            <div class="vp-bracket vp-tl" aria-hidden="true"></div>
            <div class="vp-bracket vp-tr" aria-hidden="true"></div>
            <div class="vp-bracket vp-bl" aria-hidden="true"></div>
            <div class="vp-bracket vp-br" aria-hidden="true"></div>
            <span class="vp-cross l" aria-hidden="true">+</span>
            <span class="vp-cross r" aria-hidden="true">+</span>
            <div class="cam-message" aria-live="polite"><p></p></div>
            <div class="cam-paused" aria-hidden="true"><span>FEED PAUSED</span></div>
            <span class="vp-stamp" data-k="stamp" aria-hidden="true"></span>
          </div>
          <div class="cam-sub">
            <span class="cam-time" data-k="time" role="timer" aria-label="Camera local time"></span>
            <div class="cam-ctl">
              <button type="button" class="oct" data-act="pause" aria-label="Pause" title="Pause" hidden>
                <svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="0.8"/><rect x="14" y="4" width="4" height="16" rx="0.8"/></svg>
                <svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>
              </button>
              <button type="button" class="oct" data-act="full" aria-label="Full screen" title="Full screen">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>
              </button>
            </div>
          </div>
        </div>
        <header class="cam-head">
          <div class="cam-title">
            <h2></h2>
            <div class="cam-row"><p class="cam-road"></p><span class="cam-tag">CREDIT</span></div>
            <div class="cam-row"><p class="cam-geo" data-k="at"></p><span class="cam-tag">LOC // GPS</span></div>
          </div>
          <button type="button" class="oct" data-act="close" aria-label="Close camera" title="Close (Esc)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </header>
        <div class="cam-polar" hidden>
          <p data-k="polar-who"></p>
          <p><span class="cam-season" data-k="season" hidden></span> <span data-k="updated"></span></p>
          <p data-k="ship" hidden>Shipboard camera: the pin marks a fallback port, not the ship's position.</p>
          <a data-k="source" target="_blank" rel="noopener">Open the official webcam page</a>
        </div>
        <div class="cam-why" role="status" hidden>
          <p data-k="why"></p>
          <button type="button" data-act="retry">Try live video</button>
        </div>
        <div class="cam-chans" role="group" aria-label="Nearby cameras"></div>
      </div>
    </section>`;
  document.body.append(el);

  const q = <T extends Element>(s: string) => el.querySelector<T>(s)!;
  const feed = q<HTMLElement>('.cam-feed');
  const view = q<HTMLElement>('.cam-view');
  const video = q<HTMLVideoElement>('video');
  const img = q<HTMLImageElement>('img');
  const frame = q<HTMLIFrameElement>('iframe');
  const message = q<HTMLElement>('.cam-message p');
  const status = q<HTMLElement>('[data-k="label"]');
  const pause = q<HTMLButtonElement>('[data-act="pause"]');
  /** Names the kind of feed in the header: HLS video, a still picture or an embedded player. */
  const kind = (k: string) => {
    q('[data-k="kind"]').textContent = `SYS // ${k}`;
  };
  // 2026-12-18 17:15:27 PST: year first and 24-hour, as on a recorder. The stamp is the short
  // form (12/18/2026 17:15:27) burned into the picture.
  const clockFor = (timeZone = 'America/Los_Angeles') => {
    const f = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
    });
    return (t: number) => {
      const o = Object.fromEntries(f.formatToParts(t).map(x => [x.type, x.value]));
      return {
        full: `${o.year}-${o.month}-${o.day} ${o.hour}:${o.minute}:${o.second} ${o.timeZoneName}`,
        stamp: `${o.month}/${o.day}/${o.year}  ${o.hour}:${o.minute}:${o.second}`,
      };
    };
  };

  const retry = q<HTMLButtonElement>('[data-act="retry"]');
  let current: Camera | null = null;
  retry.addEventListener('click', () => {
    if (current?.video) stream(current, current.video);
  });

  /** Undoes whatever the current feed started: players, timers, listeners. */
  let stopFeed = () => {};
  /** Jumps a paused live stream back to the live edge. */
  let goLive = () => {};
  let clockTimer = 0;
  let bootTimer = 0;
  /** Stops the channel thumbnails' streams and refresh timers. */
  let stopThumbs = () => {};

  /** Plays the opening sequence: laser line, card unfolds, frame draws, the rest staggers in. */
  function boot(): void {
    el.classList.remove('is-switching');
    el.classList.remove('is-booting');
    void el.offsetWidth; // restart the CSS animations
    el.classList.add('is-booting');
    window.clearTimeout(bootTimer);
    bootTimer = window.setTimeout(() => el.classList.remove('is-booting'), BOOT_MS);
  }

  /** Switching camera while open: only the picture re-syncs. */
  function resync(): void {
    el.classList.remove('is-booting');
    el.classList.remove('is-switching');
    void el.offsetWidth;
    el.classList.add('is-switching');
    window.clearTimeout(bootTimer);
    bootTimer = window.setTimeout(() => el.classList.remove('is-switching'), 600);
  }

  function set(state: 'load' | 'live' | 'still' | 'fail', label: string, note = ''): void {
    el.dataset.state = state;
    delete el.dataset.paused;
    status.textContent = label;
    message.textContent = note;
    view.setAttribute('aria-busy', String(state === 'load'));
    // Only live video can be paused; a snapshot is already a still.
    pause.hidden = state !== 'live';
    syncPause();
  }

  /** Keeps the pause button, the badge and the lamp in step with the video. */
  function syncPause(): void {
    const paused = el.dataset.state === 'live' && video.paused;
    if (paused) el.dataset.paused = 'true';
    else delete el.dataset.paused;
    if (el.dataset.state === 'live') status.textContent = paused ? 'Paused' : 'Live';
    const label = paused ? 'Resume live video' : 'Pause';
    pause.setAttribute('aria-label', label);
    pause.title = label;
  }

  pause.addEventListener('click', () => {
    if (video.paused) {
      goLive();
      void video.play().catch(() => {});
    } else video.pause();
  });
  video.addEventListener('pause', syncPause);
  video.addEventListener('play', syncPause);

  function snapshot(cam: Camera, why: string): void {
    stopFeed();
    kind('STILL');
    q('[data-k="why"]').textContent = why;
    q<HTMLElement>('.cam-why').hidden = false;
    retry.hidden = !cam.video;
    video.hidden = true;
    if (!cam.image) {
      img.hidden = true;
      set('fail', 'No signal', 'This camera is not sending a picture right now. Try one nearby.');
      return;
    }
    set('load', 'Connecting');
    let waiting = false;
    const show = () => {
      waiting = false;
      img.hidden = false;
      set('still', 'Snapshot');
    };
    const fail = () => {
      waiting = false;
      img.hidden = true;
      set('fail', 'No signal', 'This camera is not sending a picture right now. Try one nearby.');
    };
    const load = () => {
      // Never replace a picture that is still on its way: on a slow line none would finish.
      if (document.hidden || waiting || !cam.image) return;
      waiting = true;
      img.src = `${cam.image}${cam.image.includes('?') ? '&' : '?'}t=${Date.now()}`;
    };
    img.addEventListener('load', show);
    img.addEventListener('error', fail);
    const timer = window.setInterval(load, SNAPSHOT_MS);
    load();
    stopFeed = () => {
      window.clearInterval(timer);
      img.removeEventListener('load', show);
      img.removeEventListener('error', fail);
      img.removeAttribute('src');
      img.hidden = true;
    };
  }

  /** An Antarctic still: agency, station, season, when it was updated and the agency's own page. */
  function polar(cam: AntarcticaCamera): void {
    stopFeed();
    kind('STILL');
    q<HTMLElement>('.cam-why').hidden = true;
    video.hidden = true;
    img.hidden = true;
    const updated = q<HTMLElement>('[data-k="updated"]');
    const season = q<HTMLElement>('[data-k="season"]');
    q('[data-k="polar-who"]').textContent = `${cam.agency} \u00b7 ${cam.station}`;
    q<HTMLAnchorElement>('[data-k="source"]').href = cam.sourcePageUrl;
    q<HTMLElement>('[data-k="ship"]').hidden = !cam.mobile;
    season.hidden = !cam.seasonalWindow;
    if (cam.seasonalWindow) {
      const running = inSeason(cam.seasonalWindow);
      season.textContent = `${running ? 'Seasonal' : 'Off season'} \u00b7 ${cam.seasonalWindow.label}`;
    }
    q<HTMLElement>('.cam-polar').hidden = false;
    const unavailable = () => {
      img.hidden = true;
      if (updated.textContent?.endsWith('picture')) updated.textContent = 'Last updated: not available';
      set('fail', 'Unavailable', cam.feed_url
        ? 'No picture just now. Polar winter maintenance and satellite outages are common. Try the official page below.'
        : 'No direct picture for this camera yet. See it on the official page below.');
    };
    if (!cam.feed_url) {
      updated.textContent = 'Last updated: not available';
      unavailable();
      stopFeed = () => {};
      return;
    }
    set('load', 'Connecting');
    updated.textContent = 'Last updated: waiting for a picture';
    const stop = pollStill(
      cam,
      (src, taken) => {
        img.src = src;
        img.hidden = false;
        set('still', 'Snapshot');
        updated.textContent = taken ? `Picture taken ${utcStamp(taken)}` : `Last loaded ${utcStamp(new Date())}`;
      },
      unavailable,
    );
    stopFeed = () => {
      stop();
      img.removeAttribute('src');
      img.hidden = true;
    };
  }

  /** An embedded player (YouTube): the page's own controls, no pause or snapshot fallback. */
  function embed(url: string): void {
    stopFeed();
    kind('EMBED');
    q<HTMLElement>('.cam-why').hidden = true;
    video.hidden = true;
    img.hidden = true;
    set('load', 'Connecting');
    const loaded = () => set('live', 'Live');
    frame.addEventListener('load', loaded);
    frame.hidden = false;
    frame.src = url;
    stopFeed = () => {
      frame.removeEventListener('load', loaded);
      frame.removeAttribute('src');
      frame.hidden = true;
    };
  }

  function stream(cam: Camera, url: string): void {
    stopFeed();
    kind('HLS');
    q<HTMLElement>('.cam-why').hidden = true;
    set('load', 'Connecting');
    let gone = false;
    let destroy = () => {};
    const fallBack = (why: string) => {
      if (!gone) snapshot(cam, why);
    };
    const videoError = () => fallBack(`The browser could not play this stream (media error ${video.error?.code ?? 'unknown'}).`);
    const playing = () => {
      window.clearTimeout(timer);
      video.hidden = false;
      set('live', 'Live');
    };
    const timer = window.setTimeout(() => fallBack('The stream did not start within 25 seconds.'), STREAM_TIMEOUT_MS);
    video.hidden = false;
    video.addEventListener('playing', playing);
    stopFeed = () => {
      gone = true;
      goLive = () => {};
      window.clearTimeout(timer);
      video.removeEventListener('playing', playing);
      video.removeEventListener('error', videoError);
      destroy();
      video.removeAttribute('src');
      video.load();
      video.hidden = true;
    };

    // hls.js is only downloaded the first time someone opens a camera.
    import('hls.js')
      .then(({ default: Hls }) => {
        if (gone) return;
        if (Hls.isSupported()) {
          const hls = new Hls({ enableWorker: false });
          destroy = () => hls.destroy();
          goLive = () => {
            if (hls.liveSyncPosition != null) video.currentTime = hls.liveSyncPosition;
          };
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            const code = data.response?.code;
            fallBack(`The stream failed: ${data.details}${code ? ` (HTTP ${code})` : ''}.`);
          });
          hls.on(Hls.Events.MANIFEST_PARSED, () => void video.play().catch(() => {}));
          hls.loadSource(url);
          hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.addEventListener('error', videoError);
          goLive = () => {
            if (video.seekable.length) video.currentTime = video.seekable.end(video.seekable.length - 1);
          };
          video.src = url;
          void video.play().catch(() => {});
        } else {
          fallBack('This browser cannot play HLS video.');
        }
      })
      .catch(() => fallBack('The video player could not load.'));
  }

  function close(): void {
    if (el.hidden) return;
    stopFeed();
    stopFeed = () => {};
    stopThumbs();
    stopThumbs = () => {};
    window.clearInterval(clockTimer);
    window.clearTimeout(bootTimer);
    el.classList.remove('is-booting', 'is-switching');
    if (document.fullscreenElement === feed) void document.exitFullscreen();
    el.hidden = true;
    closed();
  }

  function open(cam: Camera): void {
    const wasHidden = el.hidden;
    current = cam;
    q('h2').textContent = cam.name;
    q('[data-k="cam"]').textContent = (cam.code ?? `CAM ${String(cam.id).padStart(4, '0')}`).toUpperCase();
    // The credit comes first, so a long road name is what gets cut.
    const credit = cam.polar ? document.createTextNode(cam.polar.credit) : creditFor(cam.agency);
    q('.cam-road').replaceChildren(credit, cam.road && cam.road !== cam.name ? ` \u00b7 ${cam.road}` : '');
    q<HTMLElement>('.cam-polar').hidden = true;
    q('[data-k="at"]').textContent = `${cam.lat.toFixed(4)}, ${cam.lng.toFixed(4)}`;
    el.setAttribute('aria-label', `${cam.polar ? 'Antarctica' : 'Traffic'} camera: ${cam.name}`);
    const clock = clockFor(cam.tz);
    const tick = () => {
      const now = Date.now();
      const local = clock(now);
      q('[data-k="time"]').textContent = local.full;
      q('[data-k="stamp"]').textContent = local.stamp;
      const iso = new Date(now).toISOString();
      q('[data-k="utc"]').textContent = `${iso.slice(0, 10)}  ${iso.slice(11, 19)} Z`;
    };
    tick();
    window.clearInterval(clockTimer);
    clockTimer = window.setInterval(tick, 1000);

    const near = all()
      .filter(c => c.id !== cam.id)
      .map(c => ({ c, miles: milesBetween(cam, c) }))
      .sort((a, b) => a.miles - b.miles)
      .slice(0, 3);
    stopThumbs();
    const stops: (() => void)[] = [];
    q('.cam-chans').replaceChildren(
      ...near.map(({ c, miles }, i) => {
        const away = `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
        const b = document.createElement('button');
        b.type = 'button';
        b.title = c.name;
        b.setAttribute('aria-label', `${c.name}, ${away} away`);
        const thumb = document.createElement('span');
        thumb.className = 'cam-thumb';
        stops.push(liveThumb(c, thumb));
        const tab = document.createElement('span');
        tab.className = 'cam-tab';
        tab.setAttribute('aria-hidden', 'true');
        tab.textContent = `FEED // ${'ABC'[i]}`;
        thumb.append(tab);
        const name = document.createElement('span');
        name.className = 'cam-chan-name';
        name.textContent = c.name;
        const far = document.createElement('span');
        far.className = 'cam-chan-far';
        far.textContent = away;
        b.append(thumb, name, far);
        b.addEventListener('click', () => select(c));
        return b;
      }),
    );
    stopThumbs = () => stops.forEach(stop => stop());

    el.hidden = false;
    if (wasHidden) boot();
    else resync();
    if (cam.polar) polar(cam.polar);
    else if (cam.embed) embed(cam.embed);
    else if (cam.video) stream(cam, cam.video);
    else snapshot(cam, `${cam.agency} publishes a still picture for this camera, updated as it comes in.`);
  }

  q('[data-act="close"]').addEventListener('click', close);
  const full = q<HTMLButtonElement>('[data-act="full"]');
  full.hidden = !document.fullscreenEnabled;
  full.addEventListener('click', () => {
    if (document.fullscreenElement === feed) void document.exitFullscreen();
    else void feed.requestFullscreen().catch(() => {});
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.fullscreenElement) close();
  });

  return { open, close };
}

export function addCameras(map: MapLibreMap): void {
  let on = false;
  let antarcticOn = false;
  let ready = false;
  let loading = false;
  let retryTimer = 0;
  let cameras: Camera[] = [];
  /** The US, Korean, Spanish and Polish lists come from separate functions, so a slow one does not hold up the other. */
  const LISTS: { url: string; cameras: Camera[]; local?: () => Promise<Camera[]> }[] = [
    { url: '/api/cameras', cameras: [] },
    { url: '/api/cameras-korea', cameras: [] },
    { url: '/api/cameras-spain', cameras: [] },
    { url: 'poland', cameras: [], local: polandCameras },
  ];
  let selected = -1;
  let hovering = false;
  /** What is on the map: the road cameras, and the Antarctic ones under either switch. */
  const shown = (): Camera[] => [...(on ? cameras : []), ...(on || antarcticOn ? ANTARCTIC : [])];

  const panel = createPanel(
    shown,
    cam => {
      choose(cam);
      map.easeTo({ center: [cam.lng, cam.lat], duration: 700 });
    },
    () => {
      selected = -1;
      mark();
      previews.sync();
    },
  );

  const previews = createCameraPreviews<Camera>(map, {
    cameras: shown,
    selected: () => selected,
    open: cam => choose(cam),
    feed: liveThumb,
  });

  function mark(): void {
    if (map.getLayer('cameras-selected')) map.setFilter('cameras-selected', ['==', ['get', 'id'], selected]);
  }

  function choose(cam: Camera): void {
    selected = cam.id;
    mark();
    panel.open(cam);
    previews.sync();
  }

  function ensure(): void {
    const data = {
      type: 'FeatureCollection' as const,
      features: shown().map(c => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [c.lng, c.lat] },
        properties: { id: c.id },
      })),
    };
    const source = map.getSource<GeoJSONSource>(SOURCE);
    if (source) source.setData(data);
    else
      map.addSource(SOURCE, {
        type: 'geojson',
        data,
      });
    // A new look drops the style's images along with its layers.
    for (const [id, image] of iconImages()) if (!map.hasImage(id)) map.addImage(id, image, { pixelRatio: ICON_RATIO });
    if (!map.getLayer('cameras-icon'))
      map.addLayer({
        id: 'cameras-icon',
        type: 'symbol',
        source: SOURCE,
        layout: {
          'icon-image': ICON,
          // Small while the whole state is in view, full size on a street.
          'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.45, 7, 0.7, 12, 1.1],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    // Last, so the open camera sits on top of its neighbours.
    if (!map.getLayer('cameras-selected'))
      map.addLayer({
        id: 'cameras-selected',
        type: 'symbol',
        source: SOURCE,
        filter: ['==', ['get', 'id'], selected],
        layout: {
          'icon-image': ICON_SELECTED,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.75, 7, 1.05, 12, 1.5],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
  }

  async function load(): Promise<void> {
    const missing = LISTS.filter(l => !l.cameras.length);
    if (!missing.length) {
      ensure();
      previews.sync();
      report('ok', cameras.length);
      return;
    }
    if (loading) return;
    loading = true;
    report('load');
    window.clearTimeout(retryTimer);
    let failed = false;
    // Each list lands on the map as soon as it arrives, so a slow one never holds up the other.
    await Promise.all(
      missing.map(async list => {
        try {
          let body: unknown;
          if (list.local) body = await list.local();
          else {
            const res = await fetch(list.url, { signal: AbortSignal.timeout(45_000) });
            if (!res.ok) throw new Error(String(res.status));
            body = await res.json();
          }
          if (!Array.isArray(body) || !body.length) throw new Error('no cameras');
          list.cameras = body as Camera[];
          cameras = LISTS.flatMap(l => l.cameras);
          if (on) {
            ensure();
            previews.sync();
            report('ok', cameras.length);
          }
        } catch (e) {
          console.warn('[cameras]', list.url, e);
          failed = true;
        }
      }),
    );
    loading = false;
    if (!on || !failed) return;
    // The layer is only lost if nothing came; otherwise just the missing list is asked for again.
    if (!cameras.length) report('fail');
    retryTimer = window.setTimeout(() => void load(), RETRY_MS);
  }

  function start(): void {
    void load();
    // Frame both coasts, unless the view is already close in on one of the camera areas (or on Korea or Poland).
    const { lng, lat } = map.getCenter();
    const west = lng > -123.2 && lng < -113.5 && lat > 34.5 && lat < 42.5;
    const newYork = lng > -74.6 && lng < -73.4 && lat > 40.3 && lat < 41.2;
    const korea = lng > 126.2 && lng < 129.6 && lat > 34.4 && lat < 38.2;
    const poland = lng > 13.5 && lng < 24.5 && lat > 48.8 && lat < 55.2;
    // Someone looking at Antarctica with its cameras on stays there.
    if (antarcticOn && lat < -45) return;
    // vite.config.ts looks for the next line exactly: change both together.
    if (map.getZoom() < 4.5 || (!west && !newYork && !korea && !poland)) {
      window.dispatchEvent(new Event('stop-spin'));
      map.flyTo({ center: [-98, 39], zoom: 3.2, duration: 2200 });
    }
  }

  function startAntarctica(): void {
    ensure();
    previews.sync();
    report('ok', ANTARCTIC.length, 'antarctica');
    window.dispatchEvent(new Event('stop-spin'));
    // Near the pole the globe is drawn larger for the same zoom, so these are low numbers.
    map.easeTo({ center: [15, -72], zoom: map.getContainer().clientWidth < 700 ? 0.5 : 1.3, duration: 2200 });
  }

  /** After either switch goes off: takes down what is no longer wanted. */
  function stop(): void {
    if (!on) window.clearTimeout(retryTimer);
    if (!shown().some(c => c.id === selected)) panel.close();
    if (shown().length) {
      ensure();
      previews.sync();
      return;
    }
    previews.sync(); // both are off: this takes every tile down
    if (hovering) map.getCanvas().style.cursor = '';
    hovering = false;
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  }

  /** The camera under a point, if any. */
  function pick(point: { x: number; y: number }): Camera | undefined {
    if (!shown().length || !map.getLayer('cameras-icon')) return undefined;
    const hits = map.queryRenderedFeatures(
      [
        [point.x - REACH, point.y - REACH],
        [point.x + REACH, point.y + REACH],
      ],
      { layers: ['cameras-icon'] },
    );
    let best: Camera | undefined;
    let bestDistance = Infinity;
    for (const hit of hits) {
      const cam = shown().find(c => c.id === hit.properties?.id);
      if (!cam) continue;
      const p = map.project([cam.lng, cam.lat]);
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      if (d < bestDistance) {
        bestDistance = d;
        best = cam;
      }
    }
    return best;
  }

  map.once('style.load', () => {
    ready = true;
    if (antarcticOn) startAntarctica();
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready && shown().length) ensure();
  });

  map.on('mousemove', e => {
    if (!shown().length) return;
    if (pick(e.point)) {
      map.getCanvas().style.cursor = 'pointer';
      hovering = true;
    } else if (hovering) {
      map.getCanvas().style.cursor = '';
      hovering = false;
    }
  });

  map.on('click', e => {
    const cam = pick(e.point);
    if (cam) choose(cam);
  });

  const button = document.createElement('button');
  button.id = 'cameras';
  button.type = 'button';
  button.textContent = 'Traffic cameras';
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    if (!ready) return;
    if (on) start();
    else stop();
  });
  document.body.append(button);

  const polarButton = document.createElement('button');
  polarButton.id = 'antarctica';
  polarButton.type = 'button';
  polarButton.textContent = 'Antarctica cams';
  polarButton.setAttribute('aria-pressed', 'false');
  polarButton.addEventListener('click', () => {
    antarcticOn = !antarcticOn;
    polarButton.setAttribute('aria-pressed', String(antarcticOn));
    if (!ready) return;
    if (antarcticOn) startAntarctica();
    else stop();
  });
  document.body.append(polarButton);

  // The Antarctica bases card asks for a station's webcam.
  window.addEventListener('open-antarctica-cam', e => {
    const cam = ANTARCTIC.find(c => c.code === (e as CustomEvent<string>).detail);
    if (!cam || !ready) return;
    if (!on && !antarcticOn) polarButton.click();
    choose(cam);
    map.easeTo({ center: [cam.lng, cam.lat], zoom: Math.max(map.getZoom(), 5), duration: 900 });
  });
}
