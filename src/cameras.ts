// The Traffic cameras layer: public cameras from Nevada DOT, Caltrans (San
// Francisco) and NYC DOT (Manhattan) as icons on the globe, and a video panel for the one you click. The
// list comes from api/cameras.ts. Video plays straight from the agency's HLS
// servers; a camera without a working stream falls back to its JPEG snapshot,
// refreshed every few seconds.
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import './cameras.css';
import { ICON, ICON_RATIO, ICON_SELECTED, iconImages } from './camera-icon';
import type { SignalState } from './temperature-legend';

type Camera = { id: number; agency: string; tz?: string; name: string; road: string; lat: number; lng: number; image?: string; video?: string };

const SOURCE = 'cameras';
const LAYERS = ['cameras-glow', 'cameras-icon', 'cameras-selected'];
const REACH = 8;
const RETRY_MS = 30_000;
const SNAPSHOT_MS = 5_000;
const STREAM_TIMEOUT_MS = 25_000;

const report = (state: SignalState, count?: number) =>
  window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: 'cameras', state, count } }));

function milesBetween(a: Camera, b: Camera): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 7917.6 * Math.asin(Math.sqrt(h));
}

function createPanel(all: () => Camera[], select: (cam: Camera) => void, closed: () => void) {
  const el = document.createElement('aside');
  el.id = 'cam';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.innerHTML = `
    <div class="cam-view">
      <video muted playsinline autoplay hidden></video>
      <img alt="" referrerpolicy="no-referrer" hidden />
      <p class="cam-message"></p>
      <span class="cam-status" aria-live="polite"></span>
    </div>
    <div class="cam-head">
      <div><h2></h2><p></p></div>
      <button type="button" data-act="full" aria-label="Full screen" title="Full screen">
        <svg viewBox="0 0 24 24"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/></svg>
      </button>
      <button type="button" data-act="close" aria-label="Close camera" title="Close (Esc)">
        <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>
    <div class="cam-why" hidden>
      <p data-k="why"></p>
      <button type="button" data-act="retry">Try live video</button>
    </div>
    <dl>
      <div><dt>Local time</dt><dd data-k="time"></dd></div>
      <div><dt>Position</dt><dd data-k="at"></dd></div>
    </dl>
    <h3>Nearby cameras</h3>
    <div class="cam-near"></div>`;
  document.body.append(el);

  const q = <T extends Element>(s: string) => el.querySelector<T>(s)!;
  const view = q<HTMLElement>('.cam-view');
  const video = q<HTMLVideoElement>('video');
  const img = q<HTMLImageElement>('img');
  const message = q<HTMLElement>('.cam-message');
  const status = q<HTMLElement>('.cam-status');
  const clockFor = (timeZone = 'America/Los_Angeles') =>
    new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });

  const retry = q<HTMLButtonElement>('[data-act="retry"]');
  let current: Camera | null = null;
  retry.addEventListener('click', () => {
    if (current?.video) stream(current, current.video);
  });

  /** Undoes whatever the current feed started: players, timers, listeners. */
  let stopFeed = () => {};
  let clockTimer = 0;

  function set(state: 'load' | 'live' | 'still' | 'fail', label: string, note = ''): void {
    el.dataset.state = state;
    status.textContent = label;
    message.textContent = note;
  }

  function snapshot(cam: Camera, why: string): void {
    stopFeed();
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

  function stream(cam: Camera, url: string): void {
    stopFeed();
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
    window.clearInterval(clockTimer);
    if (document.fullscreenElement === view) void document.exitFullscreen();
    el.hidden = true;
    closed();
  }

  function open(cam: Camera): void {
    current = cam;
    q('h2').textContent = cam.name;
    q('.cam-head p').textContent = cam.road && cam.road !== cam.name ? `${cam.road}, ${cam.agency}` : cam.agency;
    q('[data-k="at"]').textContent = `${cam.lat.toFixed(4)}, ${cam.lng.toFixed(4)}`;
    el.setAttribute('aria-label', `Traffic camera: ${cam.name}`);
    const clock = clockFor(cam.tz);
    const tick = () => {
      q('[data-k="time"]').textContent = clock.format(Date.now());
    };
    tick();
    window.clearInterval(clockTimer);
    clockTimer = window.setInterval(tick, 1000);

    const near = all()
      .filter(c => c.id !== cam.id)
      .map(c => ({ c, miles: milesBetween(cam, c) }))
      .sort((a, b) => a.miles - b.miles)
      .slice(0, 3);
    q('.cam-near').replaceChildren(
      ...near.map(({ c, miles }) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = c.name;
        const name = document.createElement('span');
        name.textContent = c.name;
        const far = document.createElement('span');
        far.textContent = `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
        b.append(name, far);
        b.addEventListener('click', () => select(c));
        return b;
      }),
    );

    el.hidden = false;
    if (cam.video) stream(cam, cam.video);
    else snapshot(cam, `${cam.agency} publishes a still picture for this camera, updated as it comes in.`);
  }

  q('[data-act="close"]').addEventListener('click', close);
  const full = q<HTMLButtonElement>('[data-act="full"]');
  full.hidden = !document.fullscreenEnabled;
  full.addEventListener('click', () => void view.requestFullscreen().catch(() => {}));
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.fullscreenElement) close();
  });

  return { open, close };
}

export function addCameras(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let loading = false;
  let retryTimer = 0;
  let cameras: Camera[] = [];
  let selected = -1;
  let hovering = false;

  const panel = createPanel(
    () => cameras,
    cam => {
      choose(cam);
      map.easeTo({ center: [cam.lng, cam.lat], duration: 700 });
    },
    () => {
      selected = -1;
      mark();
    },
  );

  function mark(): void {
    if (map.getLayer('cameras-selected')) map.setFilter('cameras-selected', ['==', ['get', 'id'], selected]);
  }

  function choose(cam: Camera): void {
    selected = cam.id;
    mark();
    panel.open(cam);
  }

  function ensure(): void {
    const data = {
      type: 'FeatureCollection' as const,
      features: cameras.map(c => ({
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
        attribution: 'Cameras: <a href="https://www.nvroads.com" target="_blank" rel="noopener">Nevada DOT</a>, <a href="https://cwwp2.dot.ca.gov" target="_blank" rel="noopener">Caltrans</a>, <a href="https://webcams.nyctmc.org" target="_blank" rel="noopener">NYC DOT</a>',
      });
    // A new look drops the style's images along with its layers.
    for (const [id, image] of iconImages()) if (!map.hasImage(id)) map.addImage(id, image, { pixelRatio: ICON_RATIO });
    if (!map.getLayer('cameras-glow'))
      map.addLayer({
        id: 'cameras-glow',
        type: 'circle',
        source: SOURCE,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 6, 12, 26],
          'circle-color': '#4fd8f5',
          'circle-opacity': 0.14,
          'circle-blur': 0.9,
        },
      });
    if (!map.getLayer('cameras-icon'))
      map.addLayer({
        id: 'cameras-icon',
        type: 'symbol',
        source: SOURCE,
        layout: {
          'icon-image': ICON,
          // Small while the whole state is in view, full size on a street.
          'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.38, 7, 0.6, 12, 1],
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
          'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 7, 0.85, 12, 1.25],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
  }

  async function load(): Promise<void> {
    if (cameras.length) {
      ensure();
      report('ok', cameras.length);
      return;
    }
    if (loading) return;
    loading = true;
    report('load');
    window.clearTimeout(retryTimer);
    try {
      const res = await fetch('/api/cameras', { signal: AbortSignal.timeout(45_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body: unknown = await res.json();
      if (!Array.isArray(body) || !body.length) throw new Error('no cameras');
      cameras = body as Camera[];
      if (on) {
        ensure();
        report('ok', cameras.length);
      }
    } catch (e) {
      console.warn('[cameras]', e);
      if (on) {
        report('fail');
        retryTimer = window.setTimeout(() => void load(), RETRY_MS);
      }
    } finally {
      loading = false;
    }
  }

  function start(): void {
    void load();
    // Frame both coasts, unless the view is already close in on one of the camera areas.
    const { lng, lat } = map.getCenter();
    const west = lng > -123.2 && lng < -113.5 && lat > 34.5 && lat < 42.5;
    const newYork = lng > -74.6 && lng < -73.4 && lat > 40.3 && lat < 41.2;
    if (map.getZoom() < 4.5 || (!west && !newYork)) {
      window.dispatchEvent(new Event('stop-spin'));
      map.flyTo({ center: [-98, 39], zoom: 3.2, duration: 2200 });
    }
  }

  function stop(): void {
    window.clearTimeout(retryTimer);
    panel.close();
    if (hovering) map.getCanvas().style.cursor = '';
    hovering = false;
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  }

  /** The camera under a point, if any. */
  function pick(point: { x: number; y: number }): Camera | undefined {
    if (!on || !map.getLayer('cameras-icon')) return undefined;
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
      const cam = cameras.find(c => c.id === hit.properties?.id);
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
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready && on && cameras.length) ensure();
  });

  map.on('mousemove', e => {
    if (!on) return;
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
}
