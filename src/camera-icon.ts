// The map marker for a traffic camera: a small CCTV camera on a wall bracket, seen from
// the side, with no badge behind it. It is drawn on a canvas once, so there is no image to load.

const SIZE = 24; // CSS px at icon-size 1
const RATIO = 2;

function draw(fill: string, edge: string): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);
  c.lineJoin = 'round';

  const shape = new Path2D();
  // The body, tipped down towards the street, and its lens hood.
  const tilt = new DOMMatrix().translate(12, 9).rotate(18);
  const body = new Path2D();
  body.roundRect(-8, -3.75, 12.5, 7.5, 2);
  body.moveTo(5.5, -2.5);
  body.lineTo(9, -4);
  body.lineTo(9, 4);
  body.lineTo(5.5, 2.5);
  body.closePath();
  shape.addPath(body, tilt);
  // The bracket: an arm down from the body to a wall plate.
  shape.moveTo(8.5, 11);
  shape.lineTo(11, 11.5);
  shape.lineTo(10, 17);
  shape.lineTo(5.5, 17);
  shape.lineTo(5.5, 20);
  shape.lineTo(3, 20);
  shape.lineTo(3, 12);
  shape.lineTo(5.5, 12);
  shape.lineTo(5.5, 14.5);
  shape.lineTo(8, 14.5);
  shape.closePath();

  // A thin outline under the fill keeps it readable on light and dark ground alike.
  c.strokeStyle = edge;
  c.lineWidth = 2.5;
  c.stroke(shape);
  c.fillStyle = fill;
  c.fill(shape);

  return c.getImageData(0, 0, canvas.width, canvas.height);
}

export const ICON = 'camera-icon';
export const ICON_SELECTED = 'camera-icon-selected';
export const ICON_RATIO = RATIO;
export const iconImages = (): [string, ImageData][] => [
  [ICON, draw('#4fd8f5', '#06141c')],
  [ICON_SELECTED, draw('#ffffff', '#0891b2')],
];
