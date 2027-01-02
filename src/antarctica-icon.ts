// The map markers for Antarctic stations: the country's flag over a small pointer whose colour
// gives the status. The pointer's tip is the station. Drawn on a canvas, so there is no image to load.

const W = 30; // CSS px at icon-size 1
const H = 29;
const RATIO = 3;
/** The flag's own size; the drawings below use these units. */
const FW = 27;
const FH = 18;

const POINTER: Record<string, string> = { 'year-round': '#22c3e6', seasonal: '#f0a32f', historic: '#93a1ab' };

type Ctx = CanvasRenderingContext2D;

const box = (c: Ctx, colour: string, x: number, y: number, w: number, h: number) => {
  c.fillStyle = colour;
  c.fillRect(x, y, w, h);
};
const bands = (c: Ctx, colours: string[]) => colours.forEach((colour, i) => box(c, colour, 0, (i * FH) / colours.length, FW, FH / colours.length));
const disc = (c: Ctx, colour: string, x: number, y: number, r: number) => {
  c.fillStyle = colour;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
};
function star(c: Ctx, colour: string, x: number, y: number, r: number, points = 5): void {
  c.fillStyle = colour;
  c.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = (i * Math.PI) / points - Math.PI / 2;
    const d = i % 2 ? r * 0.42 : r;
    c.lineTo(x + d * Math.cos(a), y + d * Math.sin(a));
  }
  c.fill();
}
/** The Union Flag, filling w by h from the top left corner. */
function union(c: Ctx, w: number, h: number): void {
  c.save();
  c.beginPath();
  c.rect(0, 0, w, h);
  c.clip();
  box(c, '#012169', 0, 0, w, h);
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(w, h);
  c.moveTo(w, 0);
  c.lineTo(0, h);
  c.strokeStyle = '#fff';
  c.lineWidth = h / 5;
  c.stroke();
  c.strokeStyle = '#c8102e';
  c.lineWidth = h / 10;
  c.stroke();
  box(c, '#fff', w / 2 - h / 6, 0, h / 3, h);
  box(c, '#fff', 0, h / 3, w, h / 3);
  box(c, '#c8102e', w / 2 - h / 10, 0, h / 5, h);
  box(c, '#c8102e', 0, h * 0.4, w, h / 5);
  c.restore();
}

const FLAGS: Record<string, (c: Ctx) => void> = {
  Argentina: c => {
    bands(c, ['#74acdf', '#fff', '#74acdf']);
    disc(c, '#f6b40e', 13.5, 9, 2.2);
  },
  Australia: c => {
    box(c, '#012169', 0, 0, FW, FH);
    union(c, FW / 2, FH / 2);
    star(c, '#fff', 6.75, 13.5, 3, 7);
    for (const [x, y, r] of [[20.25, 3.5, 1.5], [17, 8, 1.5], [23.5, 7, 1.5], [20.25, 14.5, 1.7], [22, 10.5, 0.9]]) star(c, '#fff', x, y, r, 7);
  },
  China: c => {
    box(c, '#de2910', 0, 0, FW, FH);
    star(c, '#ffde00', 5, 5, 3.2);
    for (const [x, y] of [[10, 2], [12, 4], [12, 7], [10, 9]]) star(c, '#ffde00', x, y, 1.1);
  },
  Germany: c => bands(c, ['#111', '#d00', '#fc0']),
  India: c => {
    bands(c, ['#f93', '#fff', '#138808']);
    c.strokeStyle = '#000080';
    c.lineWidth = 0.6;
    c.beginPath();
    c.arc(13.5, 9, 2.4, 0, Math.PI * 2);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 6;
      c.moveTo(13.5 - 2.4 * Math.cos(a), 9 - 2.4 * Math.sin(a));
      c.lineTo(13.5 + 2.4 * Math.cos(a), 9 + 2.4 * Math.sin(a));
    }
    c.stroke();
  },
  Italy: c => ['#009246', '#fff', '#ce2b37'].forEach((colour, i) => box(c, colour, i * 9, 0, 9, FH)),
  Japan: c => {
    box(c, '#fff', 0, 0, FW, FH);
    disc(c, '#bc002d', 13.5, 9, 5.4);
  },
  'New Zealand': c => {
    box(c, '#012169', 0, 0, FW, FH);
    union(c, FW / 2, FH / 2);
    for (const [x, y] of [[20.25, 3.5], [17.25, 8], [23.25, 7], [20.25, 14]]) {
      star(c, '#fff', x, y, 2.1);
      star(c, '#c8102e', x, y, 1.3);
    }
  },
  Norway: c => {
    box(c, '#ba0c2f', 0, 0, FW, FH);
    box(c, '#fff', 7, 0, 6, FH);
    box(c, '#fff', 0, 6, FW, 6);
    box(c, '#00205b', 8.5, 0, 3, FH);
    box(c, '#00205b', 0, 7.5, FW, 3);
  },
  Russia: c => bands(c, ['#fff', '#0039a6', '#d52b1e']),
  'South Korea': c => {
    box(c, '#fff', 0, 0, FW, FH);
    // The taegeuk: red over blue, turned to lie along the flag's diagonal.
    c.save();
    c.translate(13.5, 9);
    c.rotate(Math.atan2(2, 3));
    disc(c, '#0047a0', 0, 0, 4.5);
    c.fillStyle = '#cd2e3a';
    c.beginPath();
    c.arc(0, 0, 4.5, Math.PI, 0);
    c.fill();
    disc(c, '#cd2e3a', -2.25, 0, 2.25);
    disc(c, '#0047a0', 2.25, 0, 2.25);
    c.restore();
    // A trigram towards each corner.
    for (const a of [-1, 1].flatMap(x => [-1, 1].map(y => Math.atan2(y * 2, x * 3)))) {
      c.save();
      c.translate(13.5, 9);
      c.rotate(a);
      for (const d of [6.6, 7.8, 9]) box(c, '#111', d, -2, 0.7, 4);
      c.restore();
    }
  },
  'United Kingdom': c => union(c, FW, FH),
  'United States': c => {
    for (let i = 0; i < 13; i++) box(c, i % 2 ? '#fff' : '#b22234', 0, (i * FH) / 13, FW, FH / 13);
    box(c, '#3c3b6e', 0, 0, 12, (FH * 7) / 13);
    for (let row = 0; row < 4; row++) for (let col = 0; col < 5; col++) disc(c, '#fff', 1.6 + col * 2.2, 1.4 + row * 2.3, 0.5);
  },
};

function draw(country: string, status: string): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = W * RATIO;
  canvas.height = H * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);
  c.lineJoin = 'round';

  c.save();
  c.translate(1.5, 1.5);
  // A dark edge keeps the flag readable on ice and on sea alike.
  box(c, '#071720', -1, -1, FW + 2, FH + 2);
  c.beginPath();
  c.rect(0, 0, FW, FH);
  c.clip();
  box(c, '#93a1ab', 0, 0, FW, FH); // for a country with no drawing
  FLAGS[country]?.(c);
  c.restore();

  c.beginPath();
  c.moveTo(9.5, 22);
  c.lineTo(20.5, 22);
  c.lineTo(15, 28.5);
  c.closePath();
  c.lineWidth = 1.5;
  c.strokeStyle = '#071720';
  c.stroke();
  c.fillStyle = POINTER[status] ?? POINTER.historic;
  c.fill();

  return c.getImageData(0, 0, canvas.width, canvas.height);
}

export const STATION_ICON_RATIO = RATIO;
export const stationIconName = (country: string, status: string) => `station-${country}-${status}`;
export const stationIcon = (country: string, status: string): ImageData => draw(country, status);
