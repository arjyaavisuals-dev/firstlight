// Run from the repo root: node apply-santa.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const out = {};
function patch(file, edits) {
  let src = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (src.includes('// santa-v2')) throw new Error('Already applied.');
  for (const [find, make] of edits) {
    if (!src.includes(find)) throw new Error(`${file}: not found, nothing changed: ${find}`);
    src = src.replace(find, () => make(find));
  }
  out[file] = `${src}// santa-v2\n`;
}

patch('src/plane-3d.ts', [
  ['blendPlans, chasePlan,', f => `${f} planCamera,`],
  // Santa stays drawn in his cockpit view.
  [`layer.setVisible(next !== 'cockpit' && next !== 'wing');`,
    () => `layer.setVisible(next !== 'wing' && (next !== 'cockpit' || leadOverride?.entry?.file === 'santa-rig'));`],
  [`if (view === 'cockpit') {`, () => `if (view === 'cockpit' && model?.file === 'santa-rig') {
          // Behind and just above the sleigh, looking along the team to the horizon.
          const k = MODEL_SCALE * (distance / baseDistance);
          const at = travel(drawn.lat, drawn.lng, drawn.headingDeg + 180, 22 * k);
          plan = planCamera({
            lng: at.lng,
            lat: at.lat,
            altM: drawn.altM + camLift + 3.6 * k,
            bearingDeg: drawn.headingDeg + shownLook.yawDeg,
            pitchDeg: 90 - Math.min(85, Math.max(5, 5 - shownLook.pitchDeg)),
            viewportH: height,
          });
        } else if (view === 'cockpit') {`],
]);

patch('src/scene/createSantaRig.ts', [
  ['std(0x8a5a35', () => 'std(0x6e4e37'],
  // Real strands for beard, trim and ruffs: one instanced draw per patch.
  ['new THREE.CapsuleGeometry(radius, length, 4, 10);', f => `${f}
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
  };`],
  ['add(santa, new THREE.TorusGeometry(0.19, 0.055', f => `tufts(santa, white, 240, [0, 0.74, 0.2], [0.17, 0.17, 0.1], 1.2);
  tufts(santa, white, 140, [0, 1.09, 0], [0.21, 0.04, 0.21], 0.6);
  tufts(santa, white, 200, [0, 0.06, 0], [0.43, 0.03, 0.43], 0.6);
  ${f}`],
  ['add(sleigh, sack, velvet, [-0.05, 0.55, -1.15], [0, 0, 0.1]);', f => `${f}
  add(sleigh, sack, std(0x9a7440, { bumpMap: fur, bumpScale: 1.5, roughness: 1 }), [0.38, 0.55, -0.7], [0, 1, -0.12], [0.65, 0.7, 0.65]);`],
  ['    const legs: Leg[] = [];', f => `    // Shoulders, haunches, a shaggy chest, a pale rump and a belled harness.
    for (const s of [-1, 1]) {
      add(root, ball, hide, [s * 0.13, 0.02, 0.3], [0, 0, 0], [0.16, 0.23, 0.22]);
      add(root, ball, hide, [s * 0.13, 0.03, -0.33], [0, 0, 0], [0.17, 0.25, 0.24]);
      for (const z of [-0.2, 0.05, 0.3]) add(root, ball, gold, [s * 0.3, -0.04, z], [0, 0, 0], [0.028, 0.028, 0.028]);
    }
    add(root, ball, white, [0, 0.05, -0.53], [0, 0, 0], [0.16, 0.17, 0.09]);
    add(root, new THREE.TorusGeometry(0.28, 0.025, 6, 24), leather, [0, 0, 0.12]);
    tufts(neck, pale, 130, [0, 0.14, 0.18], [0.09, 0.19, 0.08]);
${f}`],
  ['for (const a of antlers) add(head, a, bone);', () => 'for (const a of antlers) add(head, a, bone, [0, -0.02, 0], [0, 0, 0], [1.25, 1.2, 1.25]);'],
  ['add(knee, hoof, dark, [0, -0.42, 0.01]);', f => `${f}
        add(knee, ball, hide, [0, 0, 0], [0, 0, 0], [0.065, 0.075, 0.07]);
        add(knee, ball, pale, [0, -0.31, 0.005], [0, 0, 0], [0.056, 0.085, 0.058]);`],
]);

// Written only after every edit matched.
for (const [file, src] of Object.entries(out)) writeFileSync(file, src);
console.log('Done.');
