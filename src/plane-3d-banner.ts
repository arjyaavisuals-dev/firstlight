// The banner over the 3D view naming the flight being followed: flight, aircraft, where from and to,
// and how far there is to go. The plane panel feeds it.
import './plane-3d-banner.css';
import { findPhoto } from './plane-photo';

export type BannerData = {
  /** ICAO24 address, to find the aircraft's photo. */
  hex: string;
  flight: string;
  aircraft: string;
  /** null while there is no route to show; `note` then says why. */
  route: { from: string; to: string; progress: number; km: number; arrival: number | null } | null;
  note: string;
};

const int = (n: number) => Math.round(n).toLocaleString('en-US');

/** What is left of the flight, such as "820 km to go · lands 14:05 (in 1h 12m)". */
export function remaining(progress: number, km: number, arrival: number | null, now: number): string {
  const left = `${int(km * (1 - Math.min(1, Math.max(0, progress))))} km to go`;
  if (arrival === null || arrival <= now) return left;
  const mins = Math.max(1, Math.round((arrival - now) / 60_000));
  const span = mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
  const clock = new Date(arrival).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${left} · lands ${clock} (in ${span})`;
}

export function createBanner() {
  const el = document.createElement('div');
  el.id = 'p3d-banner';
  el.hidden = true;
  el.innerHTML = `
    <figure class="bn-photo" data-b="photo" hidden>
      <a data-b="link" target="_blank" rel="noopener"><img data-b="img" alt="Photo of this aircraft" /></a>
      <figcaption data-b="credit"></figcaption>
    </figure>
    <p class="bn-head"><b data-b="flight"></b><span data-b="aircraft"></span></p>
    <p class="bn-route"><span data-b="from"></span><span aria-hidden="true">→</span><span data-b="to"></span></p>
    <div class="bn-bar"><i data-b="bar"></i></div>
    <p class="bn-foot" data-b="foot"></p>`;
  document.body.append(el);
  const node = (k: string) => el.querySelector<HTMLElement>(`[data-b="${k}"]`)!;
  const put = (k: string, v: string) => {
    if (node(k).textContent !== v) node(k).textContent = v;
  };

  const figure = node('photo');
  const img = node('img') as HTMLImageElement;
  // A picture that will not load takes its space away.
  img.addEventListener('error', () => {
    figure.hidden = true;
  });
  let hex = '';
  let shownHex = '';

  /** Ask for the photo only once the banner is on screen. */
  const loadPhoto = () => {
    if (el.hidden || !hex || hex === shownHex) return;
    const mine = (shownHex = hex);
    figure.hidden = true;
    img.removeAttribute('src');
    void findPhoto(mine).then(photo => {
      // Not found, or another plane has been chosen since.
      if (!photo || mine !== shownHex) return;
      img.src = photo.src;
      (node('link') as HTMLAnchorElement).href = photo.link;
      put('credit', `© ${photo.photographer} · Planespotters.net`);
      figure.hidden = false;
    });
  };

  return {
    show(on: boolean): void {
      el.hidden = !on;
      loadPhoto();
    },
    update(d: BannerData): void {
      hex = d.hex;
      loadPhoto();
      put('flight', d.flight);
      put('aircraft', d.aircraft);
      el.dataset.route = String(d.route !== null);
      put('from', d.route?.from ?? '');
      put('to', d.route?.to ?? '');
      node('bar').style.width = `${Math.round(Math.min(1, Math.max(0, d.route?.progress ?? 0)) * 100)}%`;
      put('foot', d.route ? remaining(d.route.progress, d.route.km, d.route.arrival, Date.now()) : d.note);
    },
  };
}
