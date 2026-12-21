// One input for every game: {out, lane} with lane 0 left, 1 straight, 2 right.
// It comes from the tongue, or from the arrow keys and fingers. In a tongue round the others are off.
import {classify, laneFromClass} from './features.js';

const KEYS = {ArrowLeft: 0, ArrowUp: 1, ArrowDown: 1, ' ': 1, ArrowRight: 2, a: 0, s: 1, w: 1, d: 2};

const TAP = 120;

export class Input {
  constructor(touchArea) {
    this.out = false; this.lane = 1; this.method = null;
    this.tracked = false; this.features = null; this.learnt = null; this.votes = [];
    this.held = [];                      // pressed keys / fingers, last one wins
    this.by = new Set();                 // how this round was played: keys, finger, hand
    this.active = () => true;            // set by the app: should keys and touch count right now?
    addEventListener('keydown', (e) => {
      const lane = KEYS[e.key];
      if (lane === undefined || e.metaKey || e.ctrlKey || e.altKey || !this.active()) return;
      e.preventDefault();
      if (!e.repeat) { this.press('k' + e.key, lane, 'keys'); this.by.add('keys'); }
    });
    addEventListener('keyup', (e) => this.release('k' + e.key));
    addEventListener('blur', () => { this.held = []; });
    const laneAt = (e) => Math.max(0, Math.min(2, Math.floor(3 * e.clientX / innerWidth)));
    touchArea.addEventListener('pointerdown', (e) => {
      if (!this.active()) return;
      touchArea.setPointerCapture(e.pointerId);
      this.press('p' + e.pointerId, laneAt(e), 'touch');
      this.by.add(e.pointerType === 'touch' ? 'finger' : 'hand');
    });
    touchArea.addEventListener('pointermove', (e) => { const h = this.held.find((x) => x.id === 'p' + e.pointerId); if (h) h.lane = laneAt(e); });
    for (const t of ['pointerup', 'pointercancel']) touchArea.addEventListener(t, (e) => this.release('p' + e.pointerId));
  }

  press(id, lane, method) { this.held = this.held.filter((h) => h.id !== id); this.held.push({id, lane, at: performance.now()}); this.method = method; }
  release(id) { const h = this.held.find((x) => x.id === id); if (h) h.up = true; }

  // What the seal says. A camera round takes nothing but the tongue: see active() in app.js.
  get mode() {
    if (this.method === 'camera') return 'tongue';
    return this.by.size === 1 ? [...this.by][0] : this.by.size ? 'hand' : this.method === 'keys' ? 'keys' : 'finger';
  }

  useCamera() { this.method = 'camera'; this.held = []; }
  forget() { this.learnt = null; this.votes = []; }

  // One camera frame (or null: no face).
  see(frame) {
    this.tracked = !!frame;
    if (!frame) { this.features = null; this.votes = []; return; }
    const prev = this.features, a = 0.6;
    this.features = prev ? Object.fromEntries(Object.entries(frame.features).map(([k, v]) => [k, prev[k] + a * (v - prev[k])])) : frame.features;
    if (this.learnt?.method === 'patch' && frame.patch) {
      this.votes.push(this.learnt.model.predict(frame.patch).c);
      if (this.votes.length > 3) this.votes.shift();
    }
  }

  read() {
    // a very quick tap still counts, also on a slow device: it stays until the game has seen it
    const now = performance.now();
    this.held = this.held.filter((h) => !(h.up && h.seen && now - h.at >= TAP));
    this.sure = this.held.length > 0;       // keys and fingers are exact; the tongue needs a steadiness check
    if (this.sure) { for (const h of this.held) h.seen = true; this.out = true; this.lane = this.held[this.held.length - 1].lane; return this; }
    if (this.method !== 'camera' || !this.tracked || !this.learnt) { this.out = false; return this; }
    if (this.learnt.method === 'patch') {
      const count = {};
      for (const c of this.votes) count[c] = (count[c] || 0) + 1;
      const best = Object.keys(count).sort((x, y) => count[y] - count[x])[0];
      const d = laneFromClass(best || 'in');
      this.out = d.out; if (d.out) this.lane = d.lane;
    } else {
      const r = classify(this.learnt.cal, this.features, {out: this.out, lane: this.lane});
      this.out = r.out; this.lane = r.lane;
    }
    return this;
  }
}
