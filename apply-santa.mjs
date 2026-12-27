// Santa's cockpit camera only. Vercel runs this before each build (see vercel.json); it edits the
// build's copy of src/plane-3d.ts. Running it twice does nothing.
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'src/plane-3d.ts';
let src = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
if (src.includes('// santa-v2')) process.exit(0);
const swap = (find, make) => {
  if (!src.includes(find)) throw new Error(`Santa camera: not found in ${file}: ${find}`);
  src = src.replace(find, () => make);
};
swap('blendPlans, chasePlan,', 'blendPlans, chasePlan, planCamera,');
swap(`layer.setVisible(next !== 'cockpit' && next !== 'wing');`,
  `layer.setVisible(next !== 'wing' && (next !== 'cockpit' || leadOverride?.entry?.file === 'santa-rig'));`);
swap(`if (view === 'cockpit') {`, `if (view === 'cockpit' && model?.file === 'santa-rig') {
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
        } else if (view === 'cockpit') {`);
writeFileSync(file, `${src}// santa-v2\n`);
console.log('Santa cockpit camera applied.');
