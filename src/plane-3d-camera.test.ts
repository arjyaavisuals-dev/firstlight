import { describe, expect, it } from 'vitest';
import {
  approachPose, blendPlans, chasePlan, clampLookPitch, easeLook, lookKeyStep, LOOK_REST, MAX_PITCH_DEG, MODEL_SCALE, planCamera,
  poseAt, stepLook, travel, wrapLookYaw, yawForHeading, type Plane3DState,
} from './plane-3d-camera';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b) < tol).toBe(true);

const state = (over: Partial<Plane3DState> = {}): Plane3DState => ({
  lng: 10, lat: 50, altM: 10_000, headingDeg: 90, speedKt: 450, onGround: false, typeCode: 'B738', helicopter: false, receivedAt: 1000, ...over,
});

describe('travel', () => {
  it('moves due east along a parallel for a short hop', () => {
    const p = travel(0, 0, 90, 111_195); // about one degree on the equator
    near(p.lng, 1, 0.01);
    near(p.lat, 0, 0.001);
  });
  it('moves due north by a degree of latitude per 111 km', () => {
    near(travel(10, 20, 0, 111_195).lat, 11, 0.01);
  });
});

describe('poseAt', () => {
  it('carries a plane on along its heading at its ground speed', () => {
    const s = state({ headingDeg: 90, lat: 0, lng: 0, speedKt: 450 });
    const p = poseAt(s, s.receivedAt + 4000); // 4 s at 450 kt is about 926 m
    near(p.lng * 111_195, 926, 5);
    near(p.lat, 0, 0.001);
  });
  it('holds a stale position after eight seconds rather than guessing further', () => {
    const s = state();
    expect(poseAt(s, s.receivedAt + 8000).lng).toBe(poseAt(s, s.receivedAt + 60_000).lng);
  });
  it('does not move a plane on the ground, and puts it at 0 m', () => {
    const p = poseAt(state({ onGround: true, altM: 30 }), 5000);
    expect(p.lng).toBe(10);
    expect(p.altM).toBe(0);
  });
});

describe('planCamera', () => {
  it('looking straight down is centred under the camera', () => {
    const c = planCamera({ lng: 5, lat: 40, altM: 1000, bearingDeg: 0, pitchDeg: 0, viewportH: 800 });
    near(c.center.lng, 5, 1e-6);
    near(c.center.lat, 40, 1e-6);
  });
  it('puts the centre ahead of the camera on its bearing when tilted', () => {
    const c = planCamera({ lng: 0, lat: 0, altM: 1000, bearingDeg: 90, pitchDeg: 60, viewportH: 800 });
    expect(c.center.lng > 0).toBe(true);
    near(c.center.lat, 0, 1e-6);
  });
  it('zooms out for a higher camera and never past the map limits', () => {
    const low = planCamera({ lng: 0, lat: 0, altM: 100, bearingDeg: 0, pitchDeg: 30, viewportH: 800 });
    const high = planCamera({ lng: 0, lat: 0, altM: 10_000, bearingDeg: 0, pitchDeg: 30, viewportH: 800 });
    expect(high.zoom < low.zoom).toBe(true);
    expect(planCamera({ lng: 0, lat: 0, altM: 3, bearingDeg: 0, pitchDeg: 0, viewportH: 800 }).zoom <= 22).toBe(true);
  });
  it('never tilts past the limit', () => {
    expect(planCamera({ lng: 0, lat: 0, altM: 500, bearingDeg: 0, pitchDeg: 120, viewportH: 800 }).pitch).toBe(MAX_PITCH_DEG);
  });
});

describe('chasePlan', () => {
  const pose = { lng: 10, lat: 50, altM: 10_000, headingDeg: 90 };
  it('looks along the plane\'s heading', () => {
    expect(chasePlan(pose, 40 * MODEL_SCALE, 800).bearing).toBe(90);
  });
  it('sits behind the plane: the centre it looks at is ahead of the plane', () => {
    expect(chasePlan(pose, 40 * MODEL_SCALE, 800).center.lng > pose.lng).toBe(true);
  });
  it('turns the camera round the plane with a yaw look', () => {
    expect(chasePlan(pose, 400, 800, { yawDeg: 90, pitchDeg: 0 }).bearing).toBe(180);
    expect(chasePlan(pose, 400, 800, { yawDeg: 180, pitchDeg: 0 }).bearing).toBe(270);
  });
  it('raises the camera when the look pitches down, and keeps it above the horizon limit', () => {
    const rest = chasePlan(pose, 400, 800).pitch;
    expect(chasePlan(pose, 400, 800, { yawDeg: 0, pitchDeg: -40 }).pitch < rest).toBe(true);
    expect(chasePlan(pose, 400, 800, { yawDeg: 0, pitchDeg: 5 }).pitch <= MAX_PITCH_DEG).toBe(true);
  });
});

describe('easing', () => {
  it('approachPose starts at the target, then closes on it', () => {
    const a = { lng: 0, lat: 0, altM: 0, headingDeg: 350 };
    const b = { lng: 1, lat: 1, altM: 100, headingDeg: 10 };
    expect(approachPose(null, b, 0.1)).toBe(b);
    const m = approachPose(a, b, 0.1);
    expect(m.lng > 0 && m.lng < 1).toBe(true);
    // The heading goes the short way across north, not the long way round.
    expect(m.headingDeg > 350 || m.headingDeg < 10).toBe(true);
  });
  it('blendPlans is each end at 0 and 1', () => {
    const a = { center: { lng: 0, lat: 0 }, zoom: 3, bearing: 0, pitch: 20 };
    const b = { center: { lng: 10, lat: 10 }, zoom: 12, bearing: 90, pitch: 70 };
    expect(blendPlans(a, b, 0)).toEqual(a);
    near(blendPlans(a, b, 1).zoom, 12, 1e-9);
    near(blendPlans(a, b, 0.5).pitch, 45, 1e-9);
  });
  it('yawForHeading points a +X nose north at 0°, east at 90°', () => {
    // rotation.y of θ takes +X to (cos θ, 0, −sin θ): north is −Z, east is +X
    near(Math.cos(yawForHeading(90)), 1, 1e-9);
    near(-Math.sin(yawForHeading(0)), -1, 1e-9);
  });
});

describe('looking around', () => {
  it('arrow keys ask for steps of 5°, Shift for 45°, other keys for nothing', () => {
    expect(lookKeyStep('ArrowLeft')).toEqual({ axis: 'yaw', sign: -1, stepDeg: 5 });
    expect(lookKeyStep('ArrowUp', true)).toEqual({ axis: 'pitch', sign: 1, stepDeg: 45 });
    expect(lookKeyStep('a')).toBeNull();
  });
  it('steps onto the grid and wraps the yaw', () => {
    let l = stepLook(LOOK_REST, lookKeyStep('ArrowRight', true));
    expect(l.yawDeg).toBe(45);
    l = stepLook({ yawDeg: 180, pitchDeg: 0 }, lookKeyStep('ArrowRight', true));
    expect(l.yawDeg).toBe(-135);
    expect(wrapLookYaw(190)).toBe(-170);
  });
  it('limits the pitch: barely up, a long way down', () => {
    expect(clampLookPitch(40)).toBe(5);
    expect(clampLookPitch(-200)).toBe(-80);
  });
  it('easeLook reaches the target and jumps when asked', () => {
    expect(easeLook(null, { yawDeg: 45, pitchDeg: 0 }, 16)).toEqual({ yawDeg: 45, pitchDeg: 0 });
    expect(easeLook(LOOK_REST, { yawDeg: 45, pitchDeg: 0 }, 5000)).toEqual({ yawDeg: 45, pitchDeg: 0 });
    const part = easeLook(LOOK_REST, { yawDeg: 45, pitchDeg: 0 }, 16);
    expect(part.yawDeg > 0 && part.yawDeg < 45).toBe(true);
  });
});
