// Wall textures for the 3D buildings: small repeating tiles of windows, drawn on a canvas.

const SIZE = 64; // image px; shown at pixel ratio 2, a floor every 4 CSS px

type Facade = { wall: string; frame: string; glass: string[]; win: [w: number, h: number]; bay: number };

const FACADES: Record<string, Facade> = {
  glass: { wall: '#5d7282', frame: '#465866', glass: ['#7f9bad', '#8aa6b8', '#718c9f', '#96b0bf'], win: [7, 6], bay: 8 },
  stone: { wall: '#c3b7a2', frame: '#d4cab7', glass: ['#4a5258', '#59636a', '#3d444b', '#7b8790'], win: [4, 5], bay: 8 },
  brick: { wall: '#96634f', frame: '#c9b8a6', glass: ['#353b42', '#4a535c', '#2d3238', '#8593a0'], win: [3, 5], bay: 8 },
  concrete: { wall: '#a6a7a3', frame: '#8e908c', glass: ['#46525b', '#56646e', '#394249', '#6f818d'], win: [12, 4], bay: 16 },
};

function draw({ wall, frame, glass, win: [w, h], bay }: Facade): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.fillStyle = wall;
  c.fillRect(0, 0, SIZE, SIZE);
  const floor = 8;
  for (let row = 0; row < SIZE / floor; row++) {
    // The floor slab.
    c.fillStyle = frame;
    c.fillRect(0, row * floor + floor - 1, SIZE, 1);
    for (let col = 0; col < SIZE / bay; col++) {
      // A fixed scatter, so the panes differ but every redraw is the same.
      c.fillStyle = glass[(row * 7 + col * 3 + ((row * col) % 5)) % glass.length];
      c.fillRect(col * bay + Math.floor((bay - w) / 2), row * floor + Math.floor((floor - h) / 2), w, h);
    }
  }
  return c.getImageData(0, 0, SIZE, SIZE);
}

export const FACADE_RATIO = 2;
export const facadeImages = (): [string, ImageData][] => Object.entries(FACADES).map(([name, f]) => [`facade-${name}`, draw(f)]);
