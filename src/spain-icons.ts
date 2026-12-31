// Map and legend icons for the Spain panel (src/spain.ts), drawn on a canvas so nothing is downloaded.
// Trains are round badges, road incidents are rounded squares.

/** Glyphs as SVG path data on a 24 x 24 grid, filled even-odd so that inner shapes are cut out. */
const GLYPHS = {
  commuter:
    'M8 2.5h8a3.5 3.5 0 0 1 3.500 3.500v9.500a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3V6A3.500 3.500 0 0 1 8 2.500z M7 6.500v5h10v-5z M8.500 14a1.300 1.300 0 1 0 .01 0z M15.500 14a1.300 1.300 0 1 0 .01 0z M7.500 19.300h2.200L7.800 22H5.600z M14.300 19.300h2.200l1.900 2.700h-2.200z',
  long: 'M12 2C7.500 2 5 6 5 11v4.500a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3V11c0-5-2.500-9-7-9z M12 5.500c-2.600 0-4.200 2.600-4.500 6h9c-.3-3.400-1.900-6-4.500-6z M8.500 14a1.300 1.300 0 1 0 .01 0z M15.500 14a1.300 1.300 0 1 0 .01 0z M7.500 19.300h2.200L7.800 22H5.600z M14.300 19.300h2.200l1.900 2.700h-2.200z',
  accident:
    'M2.500 17.200v-3.700l2-.7 2.200-3.300h6l3 3.300 3.800 1v3.400h-1.600a2.200 2.200 0 0 0-4.400 0H9.200a2.200 2.200 0 0 0-4.400 0z M7 15.700a1.600 1.600 0 1 0 .01 0z M15.700 15.700a1.600 1.600 0 1 0 .01 0z M17.500 1.500l.9 3.100 3.200-1-2 2.600 2.700 1.800-3.300.3.1 3.200-2-2.500-2.500 1.900 1-3.100-3-1.200 3.200-.8z',
  closure: 'M4.500 9.800h15v4.400h-15z',
  traffic:
    'M6.500 4.500h11l2 6.300a2 2 0 0 1 1 1.700V18h-17v-5.500a2 2 0 0 1 1-1.700z M7.800 6.500l-1.300 4h11l-1.300-4z M7 13a1.400 1.400 0 1 0 .01 0z M17 13a1.400 1.400 0 1 0 .01 0z M5 18h3v2.500H5z M16 18h3v2.500h-3z',
  weather: 'M7 14a4 4 0 0 1-.3-8 5.500 5.500 0 0 1 10.600 1A3.500 3.500 0 0 1 17 14z M8 16h2l-1.500 4.500h-2z M12.500 16h2L13 20.500h-2z M17 16h2l-1.500 4.500h-2z',
  hazard: 'M12 2.500l10 18H2z M11 9h2v6h-2z M11 16.500h2v2h-2z',
  roadworks: 'M10.500 3h3l1.300 5H9.200z M8.700 10h6.600l1.300 5H7.400z M6.800 17h10.400l.5 1.500H21V21H3v-2.500h3.300z',
};

export type IconName = keyof typeof GLYPHS;

/** Canvas pixels per side, and per CSS pixel. */
const SIZE = 96;
export const ICON_RATIO = 3;

/** A white glyph, or a dark one where the badge colour is too light for white. */
function ink(colour: string): string {
  const n = parseInt(colour.slice(1), 16);
  const light = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return light > 150 ? '#101722' : '#ffffff';
}

export function drawIcon(name: IconName, colour: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.beginPath();
  if (name === 'commuter' || name === 'long') ctx.arc(SIZE / 2, SIZE / 2, 40, 0, Math.PI * 2);
  else ctx.roundRect(9, 9, 78, 78, 20);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.translate(SIZE / 2, SIZE / 2);
  ctx.scale(2.3, 2.3);
  ctx.translate(-12, -12);
  ctx.fillStyle = ink(colour);
  ctx.fill(new Path2D(GLYPHS[name]), 'evenodd');
  return canvas;
}
