// Tongue features per frame, and a per-player calibration that learns which feature tells the
// moves apart best and where the player's own in / out / left / middle / right values lie.
//
// Features (all in the head's own axes, so turning or tilting the head changes them little):
//   out3d   reach of the fitted 3D tongue past the lower lip, forward-and-down (mm)
//   side3d  side of the fitted 3D tongue's farthest part (mm, + = the person's left)
//   dist2d  how far the tongue points reach from the mouth centre (mouth widths)
//   side2d  side of the farthest tongue points (mouth widths, + = the person's left)

export const FEATURES = ['out3d', 'side3d', 'dist2d', 'side2d'];

export function tongueFeatures(head, fitter) {
  const s3 = head.tongueSignals();
  const f = {out3d: s3.out, side3d: s3.side, dist2d: 0, side2d: 0};
  const pose = fitter.pose, q = fitter.q;
  if (!pose || !q) return f;
  const {s, r1, r2, b} = pose, p = head.positions;
  const proj = (v) => [s * (r1[0] * p[3 * v] + r1[1] * p[3 * v + 1] + r1[2] * p[3 * v + 2]) + b[0],
                       s * (r2[0] * p[3 * v] + r2[1] * p[3 * v + 1] + r2[2] * p[3 * v + 2]) + b[1]];
  const ml = proj(head.key.mouth_left), mr = proj(head.key.mouth_right);
  const mc = [(ml[0] + mr[0]) / 2, (ml[1] + mr[1]) / 2];
  const mw = Math.hypot(ml[0] - mr[0], ml[1] - mr[1]) || 1;
  let lx = r1[0], ly = r2[0];                       // the head's +x (person's left) in the image
  const ln = Math.hypot(lx, ly) || 1; lx /= ln; ly /= ln;
  const d = [], sd = [];
  for (let j = 0; j < fitter.L; j++) {
    if (!head.landmarkIsTongue[j]) continue;
    const rx = q[2 * j] - mc[0], ry = q[2 * j + 1] - mc[1];
    d.push(Math.hypot(rx, ry) / mw);
    sd.push((rx * lx + ry * ly) / mw);
  }
  const order = d.map((_, i) => i).sort((a, c) => d[c] - d[a]).slice(0, 10);
  f.dist2d = order.reduce((t, i) => t + d[i], 0) / order.length;
  f.side2d = order.reduce((t, i) => t + sd[i], 0) / order.length;
  return f;
}

const mean = (a) => a.reduce((t, v) => t + v, 0) / Math.max(1, a.length);
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))) || 1e-6; };
const sep = (a, b) => Math.abs(mean(a) - mean(b)) / Math.sqrt((sd(a) ** 2 + sd(b) ** 2) / 2);

// samples: {in: [features...], straight: [...], left: [...], right: [...]}
export function buildCalibration(samples) {
  const col = (phase, k) => samples[phase].map((f) => f[k]);
  const outPhases = ['straight', 'left', 'right'];
  // "out": the feature whose WEAKEST out move is still furthest from "in"
  let out = null;
  for (const k of ['out3d', 'dist2d']) {
    const inV = col('in', k);
    const worst = Math.min(...outPhases.map((ph) => (mean(col(ph, k)) - mean(inV)) / sd(inV)));
    const score = Math.min(...outPhases.map((ph) => sep(col(ph, k), inV))) * Math.sign(worst);
    if (!out || score > out.score) {
      const lo = mean(inV), hi = Math.min(...outPhases.map((ph) => mean(col(ph, k))));
      out = {feature: k, score, on: lo + 0.5 * (hi - lo), off: lo + 0.3 * (hi - lo)};
    }
  }
  // lanes: the feature that best separates left from right
  let side = null;
  for (const k of ['side3d', 'side2d']) {
    const L = col('left', k), R = col('right', k), S = col('straight', k);
    const score = Math.min(sep(L, R), sep(L, S), sep(R, S));
    if (!side || score > side.score) side = {feature: k, score, left: mean(L), straight: mean(S), right: mean(R)};
  }
  return {out, side, at: Date.now()};
}

// Decide {out, lane} from one frame's features (with hysteresis on the previous decision).
export function classify(cal, f, prev) {
  const o = f[cal.out.feature];
  const out = prev.out ? o > cal.out.off : o > cal.out.on;
  const v = f[cal.side.feature], c = [cal.side.left, cal.side.straight, cal.side.right];
  const dist = c.map((x) => Math.abs(v - x));
  let lane = dist.indexOf(Math.min(...dist));
  // switch only when clearly nearer the new lane (15 % of the left-right gap)
  const margin = 0.15 * Math.abs(cal.side.left - cal.side.right);
  if (lane !== prev.lane && dist[prev.lane] - dist[lane] < margin) lane = prev.lane;
  // where along left..right the tongue is, for the meter (0 = left, 1 = right)
  const t = (v - cal.side.left) / ((cal.side.right - cal.side.left) || 1);
  return {out, lane, along: Math.max(0, Math.min(1, t)), outLevel: (o - cal.out.off) / ((cal.out.on - cal.out.off) * 3 || 1)};
}

// ---- mouth patch classifier ------------------------------------------------------------------
// Google's small model finds the mouth well but often misses the tongue on a webcam (in a
// test on 2026-12-21 straight and left looked like "tongue in"). So each frame a small image patch
// around the mouth, aligned to the mouth corners, is compared with the player's own warm-up
// patches (k nearest neighbours). The patches stay in this browser (memory.js).

export const PATCH_W = 24, PATCH_H = 18;

export class PatchSampler {
  constructor() {
    this.canvas = new OffscreenCanvas(PATCH_W, PATCH_H);
    this.ctx = this.canvas.getContext('2d', {willReadFrequently: true});
    this.ctx.imageSmoothingQuality = 'high';
  }

  // cornerA, cornerB: the two mouth corners in image pixels (any order).
  sample(source, cornerA, cornerB) {
    let [a, b] = cornerA[0] <= cornerB[0] ? [cornerA, cornerB] : [cornerB, cornerA];
    const mw = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(mw > 4)) return null;
    const ux = (b[0] - a[0]) / mw, uy = (b[1] - a[1]) / mw;    // along the mouth, image-right
    const vx = -uy, vy = ux;                                     // down the face
    const W = 2.2 * mw, H = 1.7 * mw;
    const cx = (a[0] + b[0]) / 2 + vx * 0.45 * mw, cy = (a[1] + b[1]) / 2 + vy * 0.45 * mw;
    const ox = cx - ux * W / 2 - vx * H / 2, oy = cy - uy * W / 2 - vy * H / 2;
    // image = origin + [U V] * patch; draw with the inverse
    this.quad = [[ox, oy], [ox + ux * W, oy + uy * W], [ox + ux * W + vx * H, oy + uy * W + vy * H], [ox + vx * H, oy + vy * H]];
    const U = [ux * W / PATCH_W, uy * W / PATCH_W], V = [vx * H / PATCH_H, vy * H / PATCH_H];
    const det = U[0] * V[1] - V[0] * U[1];
    const m00 = V[1] / det, m01 = -V[0] / det, m10 = -U[1] / det, m11 = U[0] / det;
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#808080'; c.fillRect(0, 0, PATCH_W, PATCH_H);
    c.setTransform(m00, m10, m01, m11, -(m00 * ox + m01 * oy), -(m10 * ox + m11 * oy));
    c.drawImage(source, 0, 0);
    const px = c.getImageData(0, 0, PATCH_W, PATCH_H).data;
    const n = PATCH_W * PATCH_H, gray = new Float32Array(n), red = new Float32Array(n);
    let gm = 0, rm = 0;
    for (let i = 0; i < n; i++) {
      const r = px[4 * i], g = px[4 * i + 1], bl = px[4 * i + 2];
      gray[i] = (r + g + bl) / 3; red[i] = r - (g + bl) / 2;
      gm += gray[i]; rm += red[i];
    }
    gm /= n; rm /= n;
    let gs = 0;
    for (let i = 0; i < n; i++) gs += (gray[i] - gm) ** 2;
    gs = Math.sqrt(gs / n) + 4;
    const v = new Float32Array(2 * n);
    for (let i = 0; i < n; i++) { v[i] = (gray[i] - gm) / gs; v[n + i] = 1.5 * (red[i] - rm) / gs; }
    return v;
  }
}

const CLASSES = ['in', 'straight', 'left', 'right'];

export class PatchModel {
  // samples: {in: [{v, i}], straight: [...], ...}  (i = frame number in the warm-up)
  constructor(samples, k = 7) {
    this.k = k;
    this.items = [];
    for (const c of CLASSES) for (const s of samples[c] || []) this.items.push({c, v: s.v, i: s.i});
    // typical distance to the nearest same-class sample: frames far beyond it count as "in"
    const nn = this.items.map((it) => this.neighbours(it.v, 1, it.i)[0]?.d ?? 0).sort((a, b) => a - b);
    this.farLimit = 2.5 * (nn[Math.floor(nn.length * 0.9)] || 1);
  }

  // a model saved on an earlier visit (memory.js)
  static restore(items, k, farLimit) { return Object.assign(Object.create(PatchModel.prototype), {items, k, farLimit}); }

  neighbours(v, k, skipFrame = null) {
    const best = [];
    for (const it of this.items) {
      if (skipFrame !== null && Math.abs(it.i - skipFrame) <= 4) continue;   // not its own moment
      let d = 0;
      const w = it.v;
      for (let j = 0; j < v.length; j++) { const e = v[j] - w[j]; d += e * e; }
      if (best.length < k || d < best[best.length - 1].d) {
        best.push({d, c: it.c});
        best.sort((a, b) => a.d - b.d);
        if (best.length > k) best.pop();
      }
    }
    return best;
  }

  predict(v, skipFrame = null) {
    const nb = this.neighbours(v, this.k, skipFrame);
    const votes = Object.fromEntries(CLASSES.map((c) => [c, 0]));
    for (const n of nb) votes[n.c] += 1 / (1 + n.d / (nb[0].d + 1e-6));
    let c = CLASSES.reduce((a, b) => (votes[b] > votes[a] ? b : a));
    if (nb.length && nb[0].d > this.farLimit) c = 'in';
    return {c, votes};
  }

  // leave-moment-out accuracy per class, on the warm-up itself
  selfTest() {
    const acc = {};
    for (const c of CLASSES) {
      const mine = this.items.filter((it) => it.c === c);
      acc[c] = mine.length ? mine.filter((it) => this.predict(it.v, it.i).c === c).length / mine.length : 0;
    }
    return acc;
  }
}

export function laneFromClass(c) {
  return c === 'in' ? {out: false, lane: null} : {out: true, lane: c === 'left' ? 0 : c === 'right' ? 2 : 1};
}

// accuracy of the feature classifier on the same warm-up samples (for comparison)
export function featureSelfTest(cal, samples) {
  const acc = {};
  for (const c of CLASSES) {
    const xs = samples[c] || [];
    let ok = 0;
    for (const f of xs) {
      const r = classify(cal, f, {out: false, lane: 1});
      const got = !r.out ? 'in' : ['left', 'straight', 'right'][r.lane];
      if (got === c) ok++;
    }
    acc[c] = xs.length ? ok / xs.length : 0;
  }
  return acc;
}
