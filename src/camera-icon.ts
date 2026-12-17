// The map marker for a traffic camera: a bullet camera on a wall bracket, tipped
// down at the road, in a round badge. Drawn on a canvas, so there is no image to load.

const SIZE = 32; // CSS px at icon-size 1
const RATIO = 3;

function draw(selected: boolean): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);

  const cyan = '#4fd8f5';
  const dark = '#04121c';
  const ink = selected ? dark : '#d9f8ff';
  const cut = selected ? cyan : dark;

  c.beginPath();
  c.arc(16, 16, 14.5, 0, Math.PI * 2);
  c.fillStyle = selected ? cyan : 'rgba(4, 18, 28, 0.92)';
  c.fill();
  c.lineWidth = 1.5;
  c.strokeStyle = selected ? '#e8fbff' : cyan;
  c.stroke();

  c.fillStyle = c.strokeStyle = ink;
  c.lineCap = c.lineJoin = 'round';

  // Wall plate and elbow arm.
  c.beginPath();
  c.roundRect(7, 17.5, 2.4, 7.5, 1.2);
  c.fill();
  c.beginPath();
  c.moveTo(9, 21.2);
  c.lineTo(14.5, 21.2);
  c.lineTo(14.5, 16);
  c.lineWidth = 2;
  c.stroke();

  // Body, hood and lens, tipped toward the road.
  c.translate(15.5, 12.8);
  c.rotate(0.32);
  c.beginPath();
  c.roundRect(-8, -3.6, 15, 7.6, 2.4);
  c.fill();
  c.beginPath();
  c.roundRect(-6.5, -5.8, 16.5, 2.5, 1.2);
  c.fill();
  c.beginPath();
  c.arc(3.6, 0.3, 2.35, 0, Math.PI * 2);
  c.fillStyle = cut;
  c.fill();
  c.beginPath();
  c.arc(3.6, 0.3, 1.05, 0, Math.PI * 2);
  c.fillStyle = selected ? '#e8fbff' : cyan;
  c.fill();

  return c.getImageData(0, 0, canvas.width, canvas.height);
}

export const ICON = 'camera-icon';
export const ICON_SELECTED = 'camera-icon-selected';
export const ICON_RATIO = RATIO;
export const iconImages = (): [string, ImageData][] => [
  [ICON, draw(false)],
  [ICON_SELECTED, draw(true)],
];
