// The warm-up: four tongue positions and two decoys, recorded for a few seconds each.
// It learns this player's mouth in this light, so it runs once; memory.js keeps the result in this browser.
import {buildCalibration, featureSelfTest, PatchModel} from './features.js';

export const STEPS = [
  {key: 'in', text: 'Tongue in', sub: 'Look at the camera and relax', s: 2.5},
  {key: 'straight', text: 'Tongue straight out', sub: 'Stick it out and hold', s: 3},
  {key: 'left', text: 'Tongue to the left', sub: 'Point it at this side of the screen and hold', s: 3},
  {key: 'right', text: 'Tongue to the right', sub: 'Point it at this side of the screen and hold', s: 3},
  {key: 'in', text: 'Mouth wide open, tongue in', sub: 'Like a yawn', s: 2.5},
  {key: 'in', text: 'Big smile, tongue in', sub: 'Last one', s: 2.5},
];
const SETTLE = 0.9;    // seconds at the start of each step that don't count: still moving
const empty = () => ({in: [], straight: [], left: [], right: []});

export class Warmup {
  constructor() { this.step = 0; this.t = 0; this.n = 0; this.samples = empty(); this.patches = empty(); this.frames = []; }

  get done() { return this.step >= STEPS.length; }
  get current() { return STEPS[this.step]; }

  // The clock only runs while the face is in view.
  tick(dt, tracked) {
    if (this.done || !tracked) return;
    this.t += dt;
    if (this.t >= this.current.s) { this.step++; this.t = 0; }
  }

  add(features, patch) {
    if (this.done) return;
    const {key} = this.current;
    this.n++;
    this.frames.push({step: this.step, key, t: +this.t.toFixed(2), f: features});
    if (this.t < SETTLE) return;
    this.samples[key].push(features);
    if (patch) this.patches[key].push({v: patch, i: this.n});
  }

  // null when the camera saw too little; otherwise what the input needs to read the tongue.
  result() {
    if (!Object.values(this.samples).every((a) => a.length >= 5)) return null;
    const cal = buildCalibration(this.samples), featureAcc = featureSelfTest(cal, this.samples);
    let model = null, patchAcc = null;
    if (Object.values(this.patches).every((a) => a.length >= 5)) {
      model = new PatchModel(this.patches); patchAcc = model.selfTest();
    }
    const avg = (acc) => (acc ? Object.values(acc).reduce((t, v) => t + v, 0) / 4 : -1);
    const method = avg(patchAcc) >= avg(featureAcc) ? 'patch' : 'features';
    const accuracy = method === 'patch' ? patchAcc : featureAcc;
    return {cal, model, method, accuracy, featureAcc, patchAcc,
            weak: Object.entries(accuracy).filter(([, v]) => v < 0.8).map(([k]) => k)};
  }
}
