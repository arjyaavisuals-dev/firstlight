import { describe, expect, it } from 'vitest';
import { createFollower, type Fix } from './plane-3d-flight';

const M_PER_DEG = 111_195;
const base: Fix = { lng: 92.8, lat: 26.1, altM: 10_000, headingDeg: 90, speedKt: 450, onGround: false, at: 0 };

/** Runs 60 fps frames, returning the drawn positions as metres east / north of the start. */
function fly(fixes: { at: number; fix: Partial<Fix> }[], seconds: number) {
  const f = createFollower();
  f.update(base);
  const out: { t: number; e: number; n: number; heading: number }[] = [];
  const queue = [...fixes];
  for (let now = 0; now <= seconds * 1000; now += 1000 / 60) {
    while (queue.length && queue[0].at <= now) f.update({ ...base, ...queue.shift()!.fix, at: now });
    const p = f.step(now)!;
    out.push({
      t: now / 1000,
      e: (p.lng - base.lng) * M_PER_DEG * Math.cos((base.lat * Math.PI) / 180),
      n: (p.lat - base.lat) * M_PER_DEG,
      heading: p.headingDeg,
    });
  }
  return out;
}

const maxAccel = (pts: { t: number; e: number; n: number }[]) => {
  let worst = 0;
  for (let i = 2; i < pts.length; i++) {
    const dt = pts[i].t - pts[i - 1].t;
    const v1 = Math.hypot(pts[i].e - pts[i - 1].e, pts[i].n - pts[i - 1].n) / dt;
    const vx = (pts[i].e - pts[i - 1].e) / dt - (pts[i - 1].e - pts[i - 2].e) / dt;
    const vy = (pts[i].n - pts[i - 1].n) / dt - (pts[i - 1].n - pts[i - 2].n) / dt;
    worst = Math.max(worst, Math.hypot(vx, vy) / dt);
    expect(v1).toBeGreaterThan(0);
  }
  return worst;
};

describe('createFollower', () => {
  it('returns nothing before the first fix', () => {
    expect(createFollower().step(0)).toBeNull();
  });

  it('keeps moving at the plane speed when no new fix arrives', () => {
    const pts = fly([], 30);
    const mps = 450 * (1852 / 3600);
    expect(pts[pts.length - 1].e).toBeGreaterThan(mps * 29);
    expect(maxAccel(pts)).toBeLessThan(1);
  });

  it('absorbs a position jump without a jolt', () => {
    const pts = fly([{ at: 10_000, fix: { lat: base.lat + 0.1, lng: base.lng + 0.1 } }], 60);
    expect(maxAccel(pts)).toBeLessThan(40);
  });

  it('turns smoothly to a new heading', () => {
    const pts = fly([{ at: 5_000, fix: { headingDeg: 200 } }], 60);
    let worst = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.abs(((pts[i].heading - pts[i - 1].heading + 540) % 360) - 180);
      worst = Math.max(worst, d);
    }
    expect(worst).toBeLessThan(0.5);
  });

  it('does not stop when the fixes stop coming', () => {
    const pts = fly([], 120);
    const lateStep = Math.hypot(pts[pts.length - 1].e - pts[pts.length - 61].e, pts[pts.length - 1].n - pts[pts.length - 61].n);
    expect(lateStep).toBeGreaterThan(100);
  });

  it('neither stops nor turns back when a report lands behind it', () => {
    // Ten kilometres west of a plane flying east.
    const pts = fly([{ at: 10_000, fix: { lng: base.lng - 0.075 } }], 60);
    const mps = 450 * (1852 / 3600);
    for (let i = 60; i < pts.length; i += 60) expect(pts[i].e - pts[i - 60].e).toBeGreaterThan(mps * 0.7);
  });

  it('ignores a fix with a bad position', () => {
    const f = createFollower();
    f.update(base);
    f.update({ ...base, lat: Number.NaN });
    const p = f.step(0)!;
    expect(Number.isFinite(p.lat)).toBe(true);
  });
});
