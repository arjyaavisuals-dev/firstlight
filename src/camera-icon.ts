// The map marker for a traffic camera: a round badge with a plain video-camera symbol.
// It is drawn on a canvas here, so there is no image to load.

const SIZE = 36; // CSS px at icon-size 1
const RATIO = 3;

function draw(selected: boolean): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);
  const mid = SIZE / 2;

  const circle = (radius: number) => {
    c.beginPath();
    c.arc(mid, mid, radius, 0, Math.PI * 2);
  };

  // A second ring marks the camera that is open.
  if (selected) {
    circle(16.5);
    c.strokeStyle = '#ffffff';
    c.lineWidth = 1.5;
    c.stroke();
  }

  circle(13);
  c.fillStyle = selected ? '#4fd8f5' : '#0f1c26';
  c.fill();
  c.strokeStyle = selected ? '#ffffff' : '#4fd8f5';
  c.lineWidth = 1.75;
  c.stroke();

  // Body, then the lens hood to its right.
  c.fillStyle = selected ? '#0f1c26' : '#ffffff';
  c.beginPath();
  c.roundRect(10, 13.25, 11, 9.5, 2);
  c.fill();
  c.beginPath();
  c.moveTo(22, 16.5);
  c.lineTo(26, 14);
  c.lineTo(26, 22);
  c.lineTo(22, 19.5);
  c.closePath();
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
