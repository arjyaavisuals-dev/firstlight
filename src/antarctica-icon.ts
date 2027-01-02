// The map markers for Antarctic stations: a raised station building with its mast, on a round
// badge. The ring's colour gives the status. Drawn on a canvas, so there is no image to load.

const SIZE = 26; // CSS px at icon-size 1
const RATIO = 2;

function draw(ring: string, glyph: string): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);
  c.lineJoin = c.lineCap = 'round';

  c.beginPath();
  c.arc(13, 13, 11.5, 0, Math.PI * 2);
  c.fillStyle = '#0b1822';
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = ring;
  c.stroke();

  // A long building on stilts, with a radome and an antenna mast on its roof.
  const body = new Path2D();
  body.roundRect(5.5, 12.25, 15, 4.5, 1);
  for (const x of [7.5, 10.75, 14, 17.25]) body.rect(x, 13.75, 1.25, 1.25);
  body.moveTo(7.25, 12.25);
  body.arc(10.25, 12.25, 3, Math.PI, 0);
  body.closePath();
  c.fillStyle = glyph;
  c.fill(body, 'evenodd');

  c.beginPath();
  for (const x of [7.5, 13, 18.5]) {
    c.moveTo(x, 16.75);
    c.lineTo(x, 19);
  }
  c.moveTo(5.75, 19.25);
  c.lineTo(20.25, 19.25);
  c.moveTo(17, 12.25);
  c.lineTo(17, 6.5);
  c.lineWidth = 1;
  c.strokeStyle = glyph;
  c.stroke();
  c.beginPath();
  c.arc(17, 6.5, 1, 0, Math.PI * 2);
  c.fill();

  return c.getImageData(0, 0, canvas.width, canvas.height);
}

export const STATION_ICON_RATIO = RATIO;
/** One image for each station status, named `station-<status>`. */
export const stationIcons = (): [string, ImageData][] => [
  ['station-year-round', draw('#38bdd8', '#f1f7f9')],
  ['station-seasonal', draw('#e0a23a', '#f1f7f9')],
  ['station-historic', draw('#7d8b96', '#aab6bf')],
];
