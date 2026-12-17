// The map marker for a traffic camera. The artwork is the CCTV camera icon from
// God's Eye View (src/layers/cctv/policy.js), Copyright (c) 2026 Bilawal Sidhu,
// MIT License: https://github.com/bilawalsidhu/gods-eye-view
// It is drawn on a canvas here, so there is no image to load.

const SIZE = 36; // CSS px at icon-size 1; also the original SVG's viewBox
const RATIO = 3;

function draw(selected: boolean): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);

  if (selected) {
    // Focus brackets around the camera that is open.
    c.strokeStyle = '#fff1c2';
    c.lineWidth = 1.6;
    c.lineCap = c.lineJoin = 'round';
    for (const [x, y, dx, dy] of [[1.5, 4, 6, 6], [34.5, 4, -6, 6], [1.5, 32, 6, -6], [34.5, 32, -6, -6]]) {
      c.beginPath();
      c.moveTo(x, y + dy);
      c.lineTo(x, y);
      c.lineTo(x + dx, y);
      c.stroke();
    }
  }

  // The original's translate(4 6), moved so the camera sits centred on its point.
  c.translate(4.5, 0.75);
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke: string, width: number) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = fill;
    c.fill();
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  };
  box(0, 8, 20, 9, 2.5, '#0e1720', '#75e7ff', 1.2);
  box(17, 10, 10, 5, 1.5, '#132433', '#75e7ff', 1);

  const lens = c.createLinearGradient(20.9, 9.4, 27.1, 15.6);
  lens.addColorStop(0, '#c9f6ff');
  lens.addColorStop(0.45, '#6fd9ff');
  lens.addColorStop(1, '#1a5f78');
  c.beginPath();
  c.arc(24, 12.5, 3.1, 0, Math.PI * 2);
  c.fillStyle = lens;
  c.fill();
  c.strokeStyle = '#dbfbff';
  c.lineWidth = 0.8;
  c.stroke();

  box(6.4, 17, 4.2, 8.5, 1.2, '#10212d', '#75e7ff', 1);
  box(4.2, 24, 8.6, 2.5, 1.1, '#0b151d', '#4ecde7', 0.8);

  return c.getImageData(0, 0, canvas.width, canvas.height);
}

export const ICON = 'camera-icon';
export const ICON_SELECTED = 'camera-icon-selected';
export const ICON_RATIO = RATIO;
export const iconImages = (): [string, ImageData][] => [
  [ICON, draw(false)],
  [ICON_SELECTED, draw(true)],
];
