/**
 * The top right HUD corner: an amber L-mark, a LIVE tally with the UTC clock, and an ORB line.
 * Layout and look copied from God's Eye View's Intel HUD ("dual-reg" style: src/ui/views/IntelHudView.vue,
 * src/ui/styles/hud-styles.css), Copyright (c) 2026 Bilawal Sidhu, MIT License:
 * https://github.com/bilawalsidhu/gods-eye-view
 *
 * The data is ours:
 *  - the tally is LIVE, since every layer here is a live feed, and the clock is the real UTC time;
 *  - the ORB line is the International Space Station: its height and the direction of its
 *    ground track (ASC going north, DESC going south, then the heading in degrees). It shows
 *    only while the ISS layer is on, which publishes 'iss-telemetry' (see iss.ts).
 */
import './hud-corner.css';

type IssTelemetry = { altKm: number; heading: number } | null;

const two = (n: number) => String(n).padStart(2, '0');

/** `2026-12-20 11:19:25` (the Z is drawn apart, in amber). */
function utc(now: Date): string {
  return `${now.getUTCFullYear()}-${two(now.getUTCMonth() + 1)}-${two(now.getUTCDate())} ${two(now.getUTCHours())}:${two(now.getUTCMinutes())}:${two(now.getUTCSeconds())}`;
}

/** `DESC-215`: which way the station is going over the ground, and its heading. */
function pass(heading: number): string {
  const north = heading < 90 || heading > 270;
  return `${north ? 'ASC' : 'DESC'}-${String(Math.round(heading) % 360).padStart(3, '0')}`;
}

export function addHudCorner(): void {
  const root = document.createElement('div');
  root.id = 'hud-corner';
  root.setAttribute('aria-hidden', 'true');

  const bracket = document.createElement('div');
  bracket.className = 'hc-bracket';

  const rec = document.createElement('div');
  rec.className = 'hc-rec';
  const dot = document.createElement('span');
  dot.className = 'hc-dot';
  const label = document.createElement('span');
  label.className = 'hc-label';
  label.textContent = 'Live';
  const stamp = document.createElement('span');
  stamp.className = 'hc-stamp';
  const zulu = document.createElement('span');
  zulu.className = 'hc-zulu';
  zulu.textContent = 'Z';
  rec.append(dot, label, stamp, zulu);

  const orbit = document.createElement('div');
  orbit.className = 'hc-orbit';
  orbit.hidden = true;

  root.append(bracket, rec, orbit);
  document.body.append(root);

  const tick = () => {
    stamp.textContent = utc(new Date());
  };
  tick();
  window.setInterval(tick, 1000);

  window.addEventListener('iss-telemetry', event => {
    const t = (event as CustomEvent<IssTelemetry>).detail;
    if (!t) {
      orbit.hidden = true;
      return;
    }
    orbit.textContent = `ORB: ISS ${Math.round(t.altKm)} KM  PASS: ${pass(t.heading)}`;
    orbit.hidden = false;
  });
}
