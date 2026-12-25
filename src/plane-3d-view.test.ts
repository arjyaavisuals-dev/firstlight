import { describe, expect, it } from 'vitest';
import { planCamera } from './plane-3d-camera';
import {
  cameraAltOf, cockpitPlan, LEVEL, MAX_BANK_DEG, nextView, stepAttitude, sunScreenPos, type AttitudeState,
  frameWatch,
} from './plane-3d-view';

describe('nextView', () => {
  it('goes round chase, cockpit, wing, drone', () => {
    expect(nextView('chase')).toBe('cockpit');
    expect(nextView('cockpit')).toBe('wing');
    expect(nextView('wing')).toBe('drone');
    expect(nextView('drone')).toBe('chase');
  });
});

describe('sunScreenPos', () => {
  it('puts a sun dead ahead in the middle of the picture', () => {
    const p = sunScreenPos(0, 0, 0, 90, 1.5);
    expect(p).not.toBeNull();
    expect(p!.x).toBeCloseTo(0, 6);
    expect(p!.y).toBeCloseTo(0, 6);
  });

  it('puts a sun above the view line higher up the picture', () => {
    const p = sunScreenPos(0, 10, 0, 90, 1);
    expect(p!.y).toBeCloseTo(Math.tan((10 * Math.PI) / 180) * 3, 3);
  });

  it('puts a sun to the right of the heading on the right', () => {
    expect(sunScreenPos(20, 0, 0, 90, 1)!.x).toBeGreaterThan(0);
    expect(sunScreenPos(340, 0, 0, 90, 1)!.x).toBeLessThan(0);
  });

  it('has nothing for a sun behind the camera', () => {
    expect(sunScreenPos(180, 0, 0, 90, 1)).toBeNull();
    expect(sunScreenPos(90, 0, 0, 90, 1)).toBeNull();
  });
});

describe('stepAttitude', () => {
  const fly = (start: AttitudeState, o: { turnDegS: number; climbMs: number; onGround?: boolean }, steps: number) => {
    let a = start;
    for (let i = 0; i < steps; i++) a = stepAttitude(a, { dtS: 0.1, speedMs: 230, onGround: false, ...o });
    return a;
  };

  it('banks into a turn, the way the turn goes, and not past the limit', () => {
    const right = fly(LEVEL, { turnDegS: 3, climbMs: 0 }, 60);
    expect(right.bankDeg).toBeGreaterThan(10);
    expect(right.bankDeg).toBeLessThanOrEqual(MAX_BANK_DEG);
    expect(fly(LEVEL, { turnDegS: -3, climbMs: 0 }, 60).bankDeg).toBeLessThan(-10);
  });

  it('stays level on a straight course', () => {
    expect(Math.abs(fly(LEVEL, { turnDegS: 0, climbMs: 0 }, 60).bankDeg)).toBeLessThan(0.01);
  });

  it('pitches up to climb and down to descend', () => {
    expect(fly(LEVEL, { turnDegS: 0, climbMs: 12 }, 80).pitchDeg).toBeGreaterThan(4);
    expect(fly(LEVEL, { turnDegS: 0, climbMs: -12 }, 80).pitchDeg).toBeLessThan(0);
  });

  it('levels out on the ground', () => {
    const a = fly({ bankDeg: 20, pitchDeg: 10, vsMs: 5 }, { turnDegS: 3, climbMs: 5, onGround: true }, 80);
    expect(Math.abs(a.bankDeg)).toBeLessThan(0.1);
    expect(Math.abs(a.pitchDeg)).toBeLessThan(0.1);
  });
});

describe('cameraAltOf', () => {
  it('undoes planCamera', () => {
    const plan = planCamera({ lng: 0, lat: 0, altM: 500, bearingDeg: 0, pitchDeg: 60, viewportH: 800 });
    expect(Math.abs(cameraAltOf(plan, 800) - 500)).toBeLessThan(1);
  });
});

describe('cockpitPlan', () => {
  it('looks along the heading, turned by the look, and no more level than MapLibre allows', () => {
    const plan = cockpitPlan({ lng: 10, lat: 20, altM: 1000, headingDeg: 90 }, 1000, 40, 800, { yawDeg: 30, pitchDeg: 0 });
    expect(plan.bearing).toBeCloseTo(120, 6);
    expect(plan.pitch).toBeCloseTo(85, 6);
  });

  it('looks further down when the look does', () => {
    const plan = cockpitPlan({ lng: 10, lat: 20, altM: 1000, headingDeg: 0 }, 1000, 40, 800, { yawDeg: 0, pitchDeg: -40 });
    expect(plan.pitch).toBeCloseTo(45, 6);
  });
});

describe('frameWatch', () => {
  const run = (gap: number, seconds: number) => {
    const watch = frameWatch();
    for (let now = 1000; now < seconds * 1000; now += gap) if (watch(now, gap)) return true;
    return false;
  };

  it('gives up only on a frame rate that stays low', () => {
    expect(run(16, 40)).toBe(false);
    expect(run(50, 40)).toBe(false); // 20 a second: slower, but the mountains stay
    expect(run(100, 40)).toBe(true);
    expect(run(100, 20)).toBe(false); // a slow spell while tiles load
  });
});
