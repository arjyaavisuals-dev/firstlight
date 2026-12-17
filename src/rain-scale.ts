// RainViewer's colour scale and what the Rain layer reads from it.
// Ported from Aegis Martin (MIT License): src/components/RainBar.tsx.

export type Step = { dbz: number; color: string; name: string };

/** RainViewer's Universal Blue scale, the only one its free tiles come in, by dBZ. */
export const RAIN_SCALE: Step[] = [
  { dbz: 10, color: 'rgba(206,192,135,0.6)', name: 'Drizzle' },
  { dbz: 15, color: '#88ddee', name: 'Light rain' },
  { dbz: 20, color: '#00a3e0', name: 'Light rain' },
  { dbz: 25, color: '#0077aa', name: 'Moderate rain' },
  { dbz: 30, color: '#005588', name: 'Moderate rain' },
  { dbz: 35, color: '#ffee00', name: 'Heavy rain' },
  { dbz: 40, color: '#ffaa00', name: 'Heavy rain' },
  { dbz: 45, color: '#ff4400', name: 'Very heavy rain' },
  { dbz: 50, color: '#c10000', name: 'Storm' },
  { dbz: 55, color: '#ffaaff', name: 'Hail' },
  { dbz: 60, color: '#ff77ff', name: 'Hail' },
  { dbz: 65, color: '#ffffff', name: 'Large hail' },
];

export const SNOW_SCALE: Step[] = [
  { dbz: 10, color: '#bfffff', name: 'Light snow' },
  { dbz: 20, color: '#7fbfff', name: 'Light snow' },
  { dbz: 30, color: '#4f8fff', name: 'Moderate snow' },
  { dbz: 40, color: '#2f6fff', name: 'Heavy snow' },
  { dbz: 50, color: '#0f4fff', name: 'Heavy snow' },
  { dbz: 60, color: '#002fff', name: 'Very heavy snow' },
];

/** '#rrggbb' or 'rgba(r,g,b,a)' as [r, g, b]. */
const rgbOf = (color: string): number[] =>
  color.startsWith('#')
    ? [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16))
    : color.slice(5).split(',').slice(0, 3).map(Number);

const ALL = [...RAIN_SCALE, ...SNOW_SCALE].map(step => ({ step, rgb: rgbOf(step.color) }));

/** What a radar pixel shows: the nearest step of the scale, or null for no rain. */
export function classify([r = 0, g = 0, b = 0, a = 0]: ArrayLike<number> & Iterable<number>): Step | null {
  if (a < 24) return null;
  let best = ALL[0]!;
  let bestDistance = Infinity;
  for (const entry of ALL) {
    const d = (r - entry.rgb[0]!) ** 2 + (g - entry.rgb[1]!) ** 2 + (b - entry.rgb[2]!) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      best = entry;
    }
  }
  return best.step;
}

/** How long before now, in words: "40 min ago", "1 h 20 min ago". */
export function ago(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h} h${m ? ` ${m} min` : ''} ago` : `${m} min ago`;
}
