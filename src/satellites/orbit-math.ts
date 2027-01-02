// Where a point in space lands on the screen, matching MapLibre's globe camera. Lengths are in
// Earth radii, in the Earth-fixed frame.
import { viewAxes, type Vec3 } from '../sky-math';

export const EARTH_KM = 6371;
const RAD = Math.PI / 180;

export type View = {
  lng: number;
  lat: number;
  zoom: number;
  bearing: number;
  pitch: number;
  /** The camera's vertical field of view, degrees. */
  fov: number;
  /** Screen height, and where the map's centre sits, in CSS pixels. */
  height: number;
  cx: number;
  cy: number;
};

export const unit = (lng: number, lat: number, radius = 1): Vec3 => [
  radius * Math.cos(lat * RAD) * Math.cos(lng * RAD),
  radius * Math.cos(lat * RAD) * Math.sin(lng * RAD),
  radius * Math.sin(lat * RAD),
];

/** A projector for one frame: [x, y] on screen, or null behind the camera or behind the Earth. */
export function projector(view: View): (x: number, y: number, z: number, into?: [number, number]) => [number, number] | null {
  const { forward, right, up } = viewAxes(view.lng, view.lat, view.bearing, view.pitch);
  /** The camera's distance to the point it looks at, in pixels; also its focal length. */
  const focal = (0.5 * view.height) / Math.tan((view.fov * RAD) / 2);
  const radius = (512 * 2 ** view.zoom) / (2 * Math.PI) / Math.cos(view.lat * RAD);
  const back = focal / radius;
  const centre = unit(view.lng, view.lat);
  const c: Vec3 = [centre[0] - forward[0] * back, centre[1] - forward[1] * back, centre[2] - forward[2] * back];
  // `into` is filled and returned, to spare making a new pair for each of thousands of dots.
  return (x, y, z, into = [0, 0]) => {
    const vx = x - c[0];
    const vy = y - c[1];
    const vz = z - c[2];
    const depth = vx * forward[0] + vy * forward[1] + vz * forward[2];
    if (depth <= 0) return null;
    // Does the line of sight pass through the Earth before it gets there?
    const t = -(c[0] * vx + c[1] * vy + c[2] * vz) / (vx * vx + vy * vy + vz * vz);
    if (t > 0 && t < 1 && (c[0] + t * vx) ** 2 + (c[1] + t * vy) ** 2 + (c[2] + t * vz) ** 2 < 0.999) return null;
    into[0] = view.cx + (focal * (vx * right[0] + vy * right[1] + vz * right[2])) / depth;
    into[1] = view.cy - (focal * (vx * up[0] + vy * up[1] + vz * up[2])) / depth;
    return into;
  };
}
