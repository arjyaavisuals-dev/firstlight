// The flight of an escort mission: a plane that cruises a route at a steady height and speed on a
// clock the viewer can speed up (a real crossing takes hours). Takeoff and landing are left out: the
// plane is already at cruise at the start and simply stops at the end. Pure, so it can be tested;
// plane-3d.ts asks it for the plane's pose every frame.
import type { Pose } from './plane-3d-camera';
import type { Route } from './mission-route';

export const CRUISE_ALT_M = 10_000;
export const CRUISE_KT = 450;

/** How many times faster than life the clock may run. */
export const WARPS = [1, 10, 60, 300] as const;
export type Warp = (typeof WARPS)[number];
export const DEFAULT_WARP: Warp = 10;

export const isWarp = (v: unknown): v is Warp => WARPS.some(w => w === v);

const KT_TO_MS = 1852 / 3600;
/** The longest time one frame may advance the flight by, so a stalled tab does not leap. */
const MAX_STEP_S = 0.25;

export interface Flight {
  /** Advance the flight by `dtS` seconds of real time (the warp makes it more of the flight's). */
  step(dtS: number): void;
  setWarp(warp: Warp): void;
  setPaused(paused: boolean): void;
  /** Back to the start of the route, keeping the warp. */
  restart(): void;
  pose(): Pose;
  /** 0 at the start, 1 at the end. */
  progress(): number;
  remainingM(): number;
  arrived(): boolean;
  paused(): boolean;
  warp(): Warp;
  /** Seconds of real time until it arrives, at the current warp. */
  etaS(): number;
}

export function createFlight(route: Route, o: { altM?: number; speedKt?: number } = {}): Flight {
  const altM = o.altM ?? CRUISE_ALT_M;
  const speedMs = (o.speedKt ?? CRUISE_KT) * KT_TO_MS;
  let flown = 0;
  let warp: Warp = DEFAULT_WARP;
  let paused = false;

  const remaining = () => Math.max(0, route.lengthM - flown);

  return {
    step(dtS) {
      if (paused || flown >= route.lengthM) return;
      const dt = Math.min(MAX_STEP_S, Math.max(0, Number.isFinite(dtS) ? dtS : 0));
      flown = Math.min(route.lengthM, flown + speedMs * warp * dt);
    },
    setWarp(next) {
      if (isWarp(next)) warp = next;
    },
    setPaused(next) {
      paused = next;
    },
    restart() {
      flown = 0;
    },
    pose: () => route.poseAt(flown, altM),
    progress: () => (route.lengthM > 0 ? Math.min(1, flown / route.lengthM) : 1),
    remainingM: remaining,
    arrived: () => flown >= route.lengthM,
    paused: () => paused,
    warp: () => warp,
    etaS: () => remaining() / (speedMs * warp),
  };
}

/** How long a flight of `distM` takes at `speedKt`, in seconds of life. */
export function flightTimeS(distM: number, speedKt: number = CRUISE_KT): number {
  return distM / (speedKt * KT_TO_MS);
}

/** A span of time in words a person reads at a glance: "45 s", "12 min", "7 h 30 min". */
export function formatDuration(seconds: number): string {
  const t = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (t < 60) return `${t} s`;
  const m = Math.round(t / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** A distance in whole kilometres with thousands separators: "5,540 km". */
export function formatKm(distM: number): string {
  return `${Math.round(Math.max(0, distM) / 1000).toLocaleString('en-US')} km`;
}
