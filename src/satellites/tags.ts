// The tactical tags on satellites: corner brackets round the dot, and a plate with the name and
// class. After God's Eye View's detection overlay (src/data/detectionDraw.js, MIT License,
// copyright (c) 2026 Bilawal Sidhu).

export type Tagged = { id: number; x: number; y: number; name: string; label: string; priority: number };

/** The most tags on screen at once. */
const MAX_TAGS = 30;
const COLOUR = '#bda4ff';
const NAME_COLOUR = 'rgb(207, 189, 255)';
const HALF = 10;
const ARM = 3;
const HEIGHT = 15;
const NAME_FONT = '600 10px "JetBrains Mono", ui-monospace, monospace';
const LABEL_FONT = '500 9px "JetBrains Mono", ui-monospace, monospace';

function bracket(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const cx = x + dx * HALF;
    const cy = y + dy * HALF;
    ctx.moveTo(cx - dx * ARM, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy - dy * ARM);
  }
  // A faint colour feather, a dark casing for bright ground, then the crisp line.
  for (const [colour, width, alpha] of [[COLOUR, 4, 0.09], ['#05080c', 2.15, 0.27], [COLOUR, 1.05, 1]] as const) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.globalAlpha = alpha;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Text widths, measured once: thousands of names can be weighed up in a frame. */
const widths = new Map<string, number>();
function widthOf(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  const key = `${font}|${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    ctx.font = font;
    width = ctx.measureText(text).width;
    // Not before the web font is in: a width measured in the stand-in would stick.
    if (document.fonts.status === 'loaded') widths.set(key, width);
  }
  return width;
}

/**
 * Tags as many satellites as fit without covering one another, the most important first.
 * Returns who was tagged, so they can keep their tags next frame.
 */
export function drawTags(ctx: CanvasRenderingContext2D, satellites: Tagged[]): Set<number> {
  const taken: [number, number, number][] = [];
  const done = new Set<number>();
  ctx.textBaseline = 'alphabetic';
  for (const s of [...satellites].sort((a, b) => b.priority - a.priority)) {
    if (taken.length >= MAX_TAGS) break;
    const nameWidth = widthOf(ctx, NAME_FONT, s.name);
    const width = Math.ceil(5 + nameWidth + 5 + widthOf(ctx, LABEL_FONT, s.label) + 5);
    const left = Math.round(s.x - width / 2);
    const top = Math.round(s.y - HALF - 4 - HEIGHT);
    // The tag and its brackets need this much room.
    if (taken.some(([l, t, w]) => left < l + w + 4 && left + width + 4 > l && top < t + HEIGHT + 2 * HALF + 4 && top + HEIGHT + 2 * HALF + 4 > t)) continue;
    taken.push([left, top, width]);
    done.add(s.id);
    bracket(ctx, s.x, s.y);
    ctx.fillStyle = 'rgba(5, 8, 12, 0.84)';
    ctx.strokeStyle = 'rgba(232, 244, 255, 0.18)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.roundRect(left, top, width, HEIGHT, 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = NAME_FONT;
    ctx.fillStyle = NAME_COLOUR;
    ctx.fillText(s.name, left + 5, top + 11);
    ctx.font = LABEL_FONT;
    ctx.fillStyle = 'rgba(232, 244, 255, 0.6)';
    ctx.fillText(s.label, left + 10 + nameWidth, top + 11);
  }
  return done;
}
