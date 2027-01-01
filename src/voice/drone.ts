// A drone-like orbit: the camera circles the middle of the view. Any touch, scroll or other camera
// move takes the controls back.
import type { Map as MapLibreMap } from 'maplibre-gl';

/** Each leg is one eased turn; MapLibre takes the short way round, so it must be under 180°. */
const LEG = 90;

export function droneCamera(map: MapLibreMap) {
  let run = 0;
  let flying = 0;

  const chip = document.createElement('button');
  chip.type = 'button';
  chip.id = 'drone-stop';
  chip.textContent = '■ STOP DRONE';
  chip.hidden = true;
  document.body.append(chip);

  function stop(halt = true): void {
    if (!flying) return;
    flying = 0;
    chip.hidden = true;
    if (halt) map.stop();
  }

  /** `speed` is in degrees a second; negative turns the other way. */
  function orbit(speed = 6): void {
    stop();
    window.dispatchEvent(new Event('stop-spin'));
    const mine = (flying = ++run);
    const turn = Math.sign(speed || 1);
    const pace = Math.max(1, Math.min(30, Math.abs(speed || 6)));
    chip.hidden = false;
    let target = map.getBearing();
    const leg = () => {
      if (flying !== mine) return;
      target = map.getBearing() + LEG * turn;
      map.easeTo({ bearing: target, duration: (LEG / pace) * 1000, easing: (t: number) => t, essential: true }, { drone: mine });
    };
    const ended = (e: { drone?: number }) => {
      if (flying !== mine) return void map.off('moveend', ended);
      if (e.drone !== mine) return;
      // A leg that stopped short was interrupted.
      const short = Math.abs(((((map.getBearing() - target) % 360) + 540) % 360) - 180);
      if (short > 1) stop(false);
      else requestAnimationFrame(leg);
    };
    map.on('moveend', ended);
    leg();
  }

  return { orbit, stop: () => stop(), flying: () => flying !== 0 };
}
