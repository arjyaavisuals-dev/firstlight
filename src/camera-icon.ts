// The map marker for a traffic camera: a lens inside viewfinder brackets. Drawn
// on a canvas, so there is no image to load.

const SIZE = 32; // CSS px at icon-size 1
const RATIO = 3;

function draw(selected: boolean): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);

  const cyan = '#4fd8f5';
  const dark = '#04121c';
  const light = '#e8fbff';
  const circle = (x: number, y: number, r: number) => {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
  };

  if (selected) {
    circle(16, 16, 15);
    c.fillStyle = 'rgba(79, 216, 245, 0.22)';
    c.fill();
  }

  // The four focus brackets.
  c.strokeStyle = selected ? light : cyan;
  c.lineWidth = 2.2;
  c.lineCap = c.lineJoin = 'round';
  for (const [x, y, dx, dy] of [[3, 3, 7, 7], [29, 3, -7, 7], [3, 29, 7, -7], [29, 29, -7, -7]]) {
    c.beginPath();
    c.moveTo(x, y + dy);
    c.lineTo(x, y);
    c.lineTo(x + dx, y);
    c.stroke();
  }

  // Lens, iris and catchlight.
  circle(16, 16, 8);
  c.fillStyle = selected ? cyan : 'rgba(4, 18, 28, 0.92)';
  c.fill();
  c.lineWidth = 1.6;
  c.stroke();
  circle(16, 16, 3.4);
  c.fillStyle = selected ? dark : cyan;
  c.fill();
  circle(14.8, 14.8, 1.1);
  c.fillStyle = light;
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
