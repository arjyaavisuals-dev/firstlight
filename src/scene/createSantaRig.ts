// Santa's sleigh and nine reindeer, built in code. +Z is forward, +Y up, units are metres.
import * as THREE from 'three';

export type SantaRig = { group: THREE.Group; update: (elapsedSeconds: number) => void };

type V3 = [number, number, number];

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = 1): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  return t;
}

/** Grey noise for bump and roughness: short strokes of the given length. */
const grain = (count: number, dx: number, dy: number) => (g: CanvasRenderingContext2D, s: number) => {
  g.fillStyle = '#999';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < count; i++) {
    const v = 80 + Math.floor(Math.random() * 150);
    g.strokeStyle = `rgb(${v},${v},${v})`;
    const x = Math.random() * s;
    const y = Math.random() * s;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + dx * Math.random(), y + dy * Math.random());
    g.stroke();
  }
};

export function createSantaRig(): SantaRig {
  const group = new THREE.Group();
  const fur = canvasTexture(128, grain(2200, 2, 7), 3);
  const lacquer = canvasTexture(128, grain(300, 40, 1));
  const metal = canvasTexture(64, grain(500, 3, 1), 2);

  const std = (color: number, o: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...o });
  const hide = std(0x6e4e37, { bumpMap: fur, bumpScale: 1.2, roughnessMap: fur, roughness: 1 });
  const pale = std(0xd9c3a0, { bumpMap: fur, bumpScale: 1 });
  const dark = std(0x2b1b12);
  const bone = std(0xc9a97a, { roughness: 0.6 });
  const red = std(0xa30f14, { bumpMap: lacquer, bumpScale: 0.3, roughnessMap: lacquer, roughness: 0.45, metalness: 0.35 });
  const gold = std(0xf0bc45, { bumpMap: metal, bumpScale: 0.4, roughnessMap: metal, roughness: 0.45, metalness: 0.85 });
  const velvet = std(0x6d0f22, { bumpMap: fur, bumpScale: 0.5, roughness: 0.95 });
  const coat = std(0xc4141c, { bumpMap: fur, bumpScale: 0.4, roughness: 0.9 });
  const white = std(0xf4f1ea, { bumpMap: fur, bumpScale: 1.5, roughness: 1 });
  const skin = std(0xe9ab8a);
  const green = std(0x176b3a, { roughness: 0.5 });
  const blue = std(0x1f4f9c, { roughness: 0.5 });
  const leather = std(0x4a2a16, { roughness: 0.6 });

  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, p: V3 = [0, 0, 0], r: V3 = [0, 0, 0], s: V3 = [1, 1, 1]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...p);
    mesh.rotation.set(...r);
    mesh.scale.set(...s);
    parent.add(mesh);
    return mesh;
  };
  const ball = new THREE.SphereGeometry(1, 14, 10);
  const capsule = (radius: number, length: number) => new THREE.CapsuleGeometry(radius, length, 4, 10);
  // Strands for beard, trim and ruffs: one instanced draw per patch.
  const strand = new THREE.ConeGeometry(0.016, 0.1, 4);
  const tufts = (parent: THREE.Object3D, material: THREE.Material, count: number, c: V3, r: V3, size = 1) => {
    const mesh = new THREE.InstancedMesh(strand, material, count);
    const o = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < count; i++) {
      const y = 1 - (2 * (i + 0.5)) / count;
      const ring = Math.sqrt(1 - y * y);
      const n = new THREE.Vector3(Math.cos(i * 2.39996) * ring, y, Math.sin(i * 2.39996) * ring);
      o.position.set(c[0] + n.x * r[0], c[1] + n.y * r[1], c[2] + n.z * r[2]);
      n.y -= 1.2;
      o.quaternion.setFromUnitVectors(up, n.normalize());
      o.scale.setScalar(size);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
    }
    parent.add(mesh);
  };
  const lathe = (profile: [number, number][], segments = 16) =>
    new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  const tube = (points: V3[], radius: number, segments = 32) =>
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), segments, radius, 7);

  // The sleigh: two swept side panels, floor, front, back and seat.
  const sleigh = new THREE.Group();
  group.add(sleigh);
  const side = new THREE.Shape();
  side.moveTo(-1.7, 0.45);
  side.bezierCurveTo(-2.1, 0.9, -2.2, 1.9, -1.65, 1.95);
  side.bezierCurveTo(-1.25, 1.95, -1.35, 1.35, -0.8, 1.15);
  side.bezierCurveTo(-0.2, 0.95, 0.5, 0.9, 1.05, 1.2);
  side.bezierCurveTo(1.35, 1.6, 1.95, 1.55, 1.75, 1.15);
  side.bezierCurveTo(1.55, 0.6, 1.3, 0.45, 0.8, 0.4);
  side.closePath();
  const panel = new THREE.ExtrudeGeometry(side, { depth: 0.07, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2, curveSegments: 14 });
  panel.rotateY(-Math.PI / 2); // the shape's x becomes +Z
  for (const x of [-0.72, 0.79]) {
    add(sleigh, panel, red, [x, 0, 0]);
    const out = x < 0 ? -0.8 : 0.8;
    add(sleigh, tube([[out, 1.95, -1.65], [out, 1.4, -1.25], [out, 1.1, -0.6], [out, 1, 0.3], [out, 1.22, 1.05], [out, 1.52, 1.5], [out, 1.15, 1.75]], 0.045, 48), gold);
    add(sleigh, tube([[out, 0.55, -1.6], [out, 0.6, -0.3], [out, 0.52, 0.8], [out, 0.75, 1.45]], 0.025), gold);
    // Runners with curled fronts, on two struts.
    add(sleigh, tube([[out, 0.18, -1.95], [out, 0.03, -1.5], [out, 0.03, 0.4], [out, 0.05, 1.4], [out, 0.25, 2], [out, 0.65, 2.15], [out, 0.88, 1.85], [out, 0.66, 1.68]], 0.06, 56), gold);
    for (const z of [-1.1, 0.8]) add(sleigh, tube([[out, 0.04, z], [out * 0.95, 0.24, z + 0.08], [out * 0.9, 0.46, z]], 0.04, 10), gold);
  }
  add(sleigh, new THREE.BoxGeometry(1.45, 0.1, 2.9), red, [0, 0.45, -0.2]);
  add(sleigh, new THREE.BoxGeometry(1.45, 0.75, 0.09), red, [0, 0.82, 1.3], [0.35, 0, 0]);
  add(sleigh, new THREE.BoxGeometry(1.45, 1.2, 0.09), red, [0, 1.05, -1.72], [-0.2, 0, 0]);
  add(sleigh, capsule(0.19, 1), velvet, [0, 0.82, -0.3], [0, 0, Math.PI / 2], [1, 1, 1.5]);
  add(sleigh, capsule(0.13, 1), velvet, [0, 1.15, -0.66], [0, 0, Math.PI / 2]);

  // The sacks and the presents.
  const sack = lathe([[0, 0], [0.42, 0.04], [0.62, 0.35], [0.55, 0.7], [0.3, 0.92], [0.13, 1], [0.24, 1.18], [0.05, 1.15]], 20);
  const at = sack.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const fold = 1 + 0.07 * Math.sin(Math.atan2(at.getZ(i), at.getX(i)) * 7 + at.getY(i) * 5);
    at.setXYZ(i, at.getX(i) * fold, at.getY(i), at.getZ(i) * fold);
  }
  sack.computeVertexNormals();
  add(sleigh, sack, velvet, [-0.05, 0.55, -1.15], [0, 0, 0.1]);
  add(sleigh, sack, std(0x9a7440, { bumpMap: fur, bumpScale: 1.5, roughness: 1 }), [0.38, 0.55, -0.7], [0, 1, -0.12], [0.65, 0.7, 0.65]);
  add(sleigh, new THREE.TorusGeometry(0.14, 0.028, 8, 16), gold, [-0.15, 1.54, -1.15], [Math.PI / 2, 0, 0]);
  const gift = (size: number, paper: THREE.Material, p: V3, turn: number) => {
    const g = new THREE.Group();
    g.position.set(...p);
    g.rotation.set(0, turn, turn * 0.25);
    add(g, new THREE.BoxGeometry(size, size, size), paper);
    add(g, new THREE.BoxGeometry(size * 1.04, size * 1.04, size * 0.16), gold);
    add(g, new THREE.BoxGeometry(size * 0.16, size * 1.04, size * 1.04), gold);
    for (const s of [-1, 1]) add(g, new THREE.TorusGeometry(size * 0.14, size * 0.04, 6, 12), gold, [s * size * 0.12, size * 0.6, 0], [0, 0, s * 0.6]);
    sleigh.add(g);
  };
  gift(0.44, green, [0.43, 0.9, -0.98], 0.5);
  gift(0.36, blue, [0.3, 1.35, -1.22], -0.4);
  gift(0.3, coat, [-0.5, 0.9, -0.82], 0.8);

  // Santa, seated and facing the team.
  const santa = new THREE.Group();
  santa.position.set(0, 0.95, -0.2);
  sleigh.add(santa);
  add(santa, lathe([[0, 0], [0.42, 0.02], [0.4, 0.3], [0.33, 0.55], [0.26, 0.72], [0, 0.82]]), coat);
  add(santa, new THREE.TorusGeometry(0.41, 0.06, 8, 24), white, [0, 0.05, 0], [Math.PI / 2, 0, 0]);
  add(santa, new THREE.TorusGeometry(0.385, 0.045, 8, 24), dark, [0, 0.28, 0], [Math.PI / 2, 0, 0]);
  add(santa, new THREE.BoxGeometry(0.14, 0.11, 0.05), gold, [0, 0.28, 0.42]);
  add(santa, capsule(0.04, 0.45), white, [0, 0.5, 0.33], [-0.2, 0, 0]);
  add(santa, ball, skin, [0, 0.95, 0.02], [0, 0, 0], [0.2, 0.21, 0.2]);
  add(santa, ball, skin, [0, 0.95, 0.22], [0, 0, 0], [0.05, 0.045, 0.05]);
  for (const x of [-0.07, 0.07]) add(santa, ball, dark, [x, 1.0, 0.2], [0, 0, 0], [0.022, 0.022, 0.022]);
  for (const [x, y, z, r] of [[0, 0.76, 0.19, 0.16], [-0.12, 0.83, 0.15, 0.11], [0.12, 0.83, 0.15, 0.11], [0, 0.64, 0.22, 0.1], [-0.06, 0.9, 0.21, 0.06], [0.06, 0.9, 0.21, 0.06]]) {
    add(santa, ball, white, [x, y, z], [0, 0, 0], [r, r, r * 0.7]);
  }
  tufts(santa, white, 240, [0, 0.74, 0.2], [0.17, 0.17, 0.1], 1.2);
  tufts(santa, white, 140, [0, 1.09, 0], [0.21, 0.04, 0.21], 0.6);
  tufts(santa, white, 200, [0, 0.06, 0], [0.43, 0.03, 0.43], 0.6);
  add(santa, new THREE.TorusGeometry(0.19, 0.055, 8, 20), white, [0, 1.09, 0], [Math.PI / 2 - 0.15, 0, 0]);
  add(santa, tube([[0, 1.1, 0], [0, 1.38, -0.06], [0.08, 1.42, -0.27], [0.18, 1.24, -0.4]], 0.075, 16), coat);
  add(santa, ball, coat, [0, 1.14, -0.01], [0, 0, 0], [0.18, 0.17, 0.18]);
  add(santa, ball, white, [0.19, 1.2, -0.41], [0, 0, 0], [0.11, 0.11, 0.11]);
  for (const s of [-1, 1]) {
    add(santa, tube([[s * 0.27, 0.64, 0], [s * 0.46, 0.42, 0.16], [s * 0.26, 0.36, 0.52]], 0.095, 14), coat);
    add(santa, ball, white, [s * 0.27, 0.36, 0.51], [0, 0, 0], [0.11, 0.11, 0.08]);
    add(santa, ball, dark, [s * 0.24, 0.36, 0.6], [0, 0, 0], [0.09, 0.08, 0.11]);
    add(santa, capsule(0.13, 0.4), coat, [s * 0.2, 0.05, 0.42], [Math.PI / 2, 0, 0]);
    add(santa, capsule(0.11, 0.3), dark, [s * 0.2, -0.17, 0.72]);
    add(santa, capsule(0.1, 0.14), dark, [s * 0.2, -0.36, 0.82], [Math.PI / 2, 0, 0]);
  }

  // Reindeer parts, shared by all nine.
  const torso = lathe([[0, -0.62], [0.17, -0.57], [0.27, -0.35], [0.25, 0], [0.31, 0.32], [0.24, 0.52], [0, 0.6]]);
  torso.rotateX(Math.PI / 2);
  const neckShape = lathe([[0, 0], [0.17, 0.03], [0.12, 0.3], [0.09, 0.52], [0, 0.56]], 12);
  const headShape = lathe([[0, -0.14], [0.12, -0.08], [0.13, 0.04], [0.085, 0.2], [0.065, 0.34], [0, 0.39]], 12);
  headShape.rotateX(Math.PI / 2);
  const ear = lathe([[0, 0], [0.05, 0.05], [0.035, 0.14], [0, 0.19]], 8);
  const tail = lathe([[0, 0], [0.08, 0.06], [0.05, 0.17], [0, 0.21]], 8);
  const antlers = [-1, 1].flatMap(s => [
    tube([[s * 0.06, 0.1, 0], [s * 0.2, 0.34, -0.1], [s * 0.34, 0.55, -0.06], [s * 0.33, 0.72, 0.12]], 0.024, 14),
    tube([[s * 0.1, 0.18, -0.02], [s * 0.12, 0.27, 0.13], [s * 0.1, 0.38, 0.18]], 0.017, 8),
    tube([[s * 0.22, 0.37, -0.1], [s * 0.27, 0.5, -0.24], [s * 0.26, 0.63, -0.25]], 0.017, 8),
    tube([[s * 0.33, 0.53, -0.06], [s * 0.47, 0.64, -0.04], [s * 0.5, 0.76, 0.02]], 0.015, 8),
  ]);
  const upperFront = capsule(0.07, 0.28);
  const upperHind = capsule(0.095, 0.26);
  const shin = capsule(0.045, 0.3);
  const hoof = lathe([[0, 0], [0.075, 0.01], [0.05, 0.1], [0, 0.11]], 8);

  type Leg = { hip: THREE.Group; knee: THREE.Group; front: boolean; offset: number };
  type Deer = { root: THREE.Group; neck: THREE.Group; legs: Leg[]; phase: number };
  const deer: Deer[] = [];
  const reindeer = (x: number, z: number, phase: number) => {
    const root = new THREE.Group();
    root.position.set(x, 0.85, z);
    group.add(root);
    add(root, torso, hide);
    add(root, ball, pale, [0, -0.1, -0.03], [0, 0, 0], [0.2, 0.17, 0.46]);
    add(root, ball, pale, [0, 0.02, -0.52], [0, 0, 0], [0.17, 0.18, 0.11]);
    add(root, tail, pale, [0, 0.1, -0.56], [-2.2, 0, 0]);
    add(root, new THREE.TorusGeometry(0.19, 0.035, 8, 18), coat, [0, 0.18, 0.47], [0.65, 0, 0]);
    add(root, ball, gold, [0, 0, 0.62], [0, 0, 0], [0.055, 0.055, 0.055]);
    const neck = new THREE.Group();
    neck.position.set(0, 0.08, 0.4);
    root.add(neck);
    add(neck, neckShape, hide, [0, 0, 0], [0.65, 0, 0]);
    add(neck, ball, pale, [0, 0.18, 0.2], [0.65, 0, 0], [0.1, 0.22, 0.08]);
    const head = new THREE.Group();
    head.position.set(0, 0.48, 0.36);
    head.rotation.x = 0.2;
    neck.add(head);
    add(head, headShape, hide);
    add(head, ball, pale, [0, -0.02, 0.29], [0, 0, 0], [0.08, 0.075, 0.1]);
    add(head, ball, dark, [0, 0.01, 0.39], [0, 0, 0], [0.045, 0.04, 0.035]);
    for (const s of [-1, 1]) {
      add(head, ball, dark, [s * 0.105, 0.05, 0.09], [0, 0, 0], [0.027, 0.027, 0.027]);
      add(head, ear, hide, [s * 0.1, 0.06, -0.05], [-0.4, 0, -s * 1.1]);
    }
    for (const a of antlers) add(head, a, bone, [0, -0.02, 0], [0, 0, 0], [1.25, 1.2, 1.25]);
    // Shoulders, haunches, a shaggy chest, a pale rump and a belled harness.
    for (const s of [-1, 1]) {
      add(root, ball, hide, [s * 0.13, 0.02, 0.3], [0, 0, 0], [0.16, 0.23, 0.22]);
      add(root, ball, hide, [s * 0.13, 0.03, -0.33], [0, 0, 0], [0.17, 0.25, 0.24]);
      for (const z of [-0.2, 0.05, 0.3]) add(root, ball, gold, [s * 0.3, -0.04, z], [0, 0, 0], [0.028, 0.028, 0.028]);
    }
    add(root, ball, white, [0, 0.05, -0.53], [0, 0, 0], [0.16, 0.17, 0.09]);
    add(root, new THREE.TorusGeometry(0.28, 0.025, 6, 24), leather, [0, 0, 0.12]);
    tufts(neck, pale, 130, [0, 0.14, 0.18], [0.09, 0.19, 0.08]);
    const legs: Leg[] = [];
    for (const front of [true, false]) {
      for (const s of [-1, 1]) {
        const hip = new THREE.Group();
        hip.position.set(s * 0.17, -0.05, front ? 0.32 : -0.34);
        root.add(hip);
        add(hip, front ? upperFront : upperHind, hide, [0, -0.19, 0]);
        const knee = new THREE.Group();
        knee.position.y = -0.4;
        hip.add(knee);
        add(knee, shin, hide, [0, -0.17, 0]);
        add(knee, hoof, dark, [0, -0.42, 0.01]);
        add(knee, ball, hide, [0, 0, 0], [0, 0, 0], [0.065, 0.075, 0.07]);
        add(knee, ball, pale, [0, -0.31, 0.005], [0, 0, 0], [0.056, 0.085, 0.058]);
        legs.push({ hip, knee, front, offset: s * 0.35 });
      }
    }
    deer.push({ root, neck, legs, phase });
    return head;
  };
  for (let pair = 0; pair < 4; pair++) {
    for (const s of [-1, 1]) reindeer(s * 0.62, 3.1 + pair * 1.4, pair * 0.8 + s * 0.25);
  }
  const rudolph = reindeer(0, 8.7, 3.6);

  // Rudolph's nose and its glow.
  add(rudolph, ball, std(0xff3b1a, { emissive: 0xff2200, emissiveIntensity: 2.5 }), [0, 0.01, 0.41], [0, 0, 0], [0.07, 0.065, 0.065]);
  const glow = canvasTexture(64, (g, s) => {
    const fade = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    fade.addColorStop(0, 'rgba(255,255,255,1)');
    fade.addColorStop(0.3, 'rgba(255,255,255,0.5)');
    fade.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = fade;
    g.fillRect(0, 0, s, s);
  });
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff3010, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
  halo.position.set(0, 0.01, 0.44);
  halo.scale.setScalar(0.9);
  rudolph.add(halo);

  // Reins from the sleigh to the leader.
  for (const s of [-1, 1]) {
    const points: V3[] = [[s * 0.25, 1.35, 0.35], [s * 0.45, 1.3, 1.6]];
    for (let pair = 0; pair < 4; pair++) points.push([s * 0.4, 1.08, 3.55 + pair * 1.4]);
    points.push([s * 0.17, 1.08, 9.15]);
    add(group, tube(points, 0.014, 80), leather);
  }

  // Gold sparkles trailing from the runners. Point size is in screen pixels.
  const COUNT = 90;
  const places = new Float32Array(COUNT * 3);
  const sparks = new THREE.BufferGeometry();
  sparks.setAttribute('position', new THREE.BufferAttribute(places, 3));
  const trail = new THREE.Points(sparks, new THREE.PointsMaterial({ map: glow, color: 0xffd270, size: 7, sizeAttenuation: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
  group.add(trail);

  const update = (t: number) => {
    sleigh.position.y = Math.sin(t * 2.1) * 0.05;
    sleigh.rotation.set(Math.sin(t * 1.7) * 0.03, 0, Math.sin(t * 1.1) * 0.025);
    santa.rotation.z = Math.sin(t * 1.1 + 1) * 0.03;
    for (const d of deer) {
      const p = t * Math.PI * 2 * 1.4 - d.phase;
      d.root.position.y = 0.85 + 0.13 * Math.sin(p);
      d.root.rotation.x = -0.07 * Math.cos(p);
      d.neck.rotation.x = 0.09 * Math.sin(p + 1);
      for (const leg of d.legs) {
        const q = p + leg.offset + (leg.front ? 0 : Math.PI * 0.75);
        leg.hip.rotation.x = 0.65 * Math.sin(q);
        // Forelegs fold the foot back at the knee; hind legs fold it forward at the hock.
        leg.knee.rotation.x = (leg.front ? 1.3 : -1) * Math.max(0.1, Math.cos(q));
      }
    }
    for (let i = 0; i < COUNT; i++) {
      const age = (t * 0.55 + i / COUNT) % 1;
      places[i * 3] = (i % 2 ? 0.8 : -0.8) + Math.sin(i * 12.9 + t * 3) * 0.35 * age;
      places[i * 3 + 1] = 0.08 + Math.sin(i * 7.7 + t * 4) * 0.3 * age - 0.3 * age;
      places[i * 3 + 2] = -1.9 - age * 6;
    }
    sparks.attributes.position.needsUpdate = true;
  };
  update(0);
  return { group, update };
}

/** The rig ready for the 3D layer: nose along +X and centred. Its `userData.update` moves it. */
export function buildSanta(): { object: THREE.Object3D; dispose: () => void } {
  const rig = createSantaRig();
  const wrapper = new THREE.Group();
  wrapper.rotation.y = Math.PI / 2;
  wrapper.add(rig.group);
  const object = new THREE.Group();
  object.add(wrapper);
  object.updateMatrixWorld(true);
  const box = new THREE.Box3();
  object.traverse(o => {
    if ((o as THREE.Mesh).isMesh) box.expandByObject(o);
  });
  wrapper.position.sub(box.getCenter(new THREE.Vector3()));
  object.userData = { santa: true, update: rig.update };
  return {
    object,
    dispose: () => {
      object.traverse(o => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as THREE.MeshStandardMaterial | undefined;
        material?.map?.dispose();
        material?.bumpMap?.dispose();
        material?.dispose();
      });
    },
  };
}
