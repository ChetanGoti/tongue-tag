// Pure parts of the page: crop geometry, the solver, and the fitter on a synthetic head
// (a small made-up mesh, so the test needs no downloaded assets).
import test from 'node:test';
import assert from 'node:assert/strict';
import {squareBox, expandBox, roiFromBox, tightBox, overlap} from '../web/js/roi.js';
import {Head, Fitter, solveSPD} from '../web/js/head.js';

const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

test('squareBox keeps the larger side about the centre (GNM set_aspect_ratio(1))', () => {
  const b = squareBox({x: 10, y: 20, w: 100, h: 40});
  assert.deepEqual(b, {x: 10, y: -10, w: 100, h: 100});
});

test('roiFromBox squares then expands by 20 %', () => {
  const r = roiFromBox({x: 0, y: 0, w: 50, h: 100});
  close(r.w, 120, 1e-9, 'w'); close(r.h, 120, 1e-9, 'h');
  close(r.x + r.w / 2, 25, 1e-9, 'centre x'); close(r.y + r.h / 2, 50, 1e-9, 'centre y');
  assert.deepEqual(expandBox({x: 0, y: 0, w: 10, h: 10}, 0), {x: 0, y: 0, w: 10, h: 10});
});

test('tightBox ignores non-finite points; overlap is IoU', () => {
  const b = tightBox(Float32Array.from([1, 2, 5, 9, NaN, 4, 3, Infinity]));
  assert.deepEqual(b, {x: 1, y: 2, w: 4, h: 7});
  close(overlap({x: 0, y: 0, w: 2, h: 2}, {x: 1, y: 0, w: 2, h: 2}), 1 / 3, 1e-12, 'iou');
});

test('solveSPD solves a symmetric positive-definite system and refuses a singular one', () => {
  const A = Float64Array.from([4, 1, 0, 1, 3, 1, 0, 1, 2]);
  const x = solveSPD(A.slice(), [1, 2, 3], 3);
  const r = [4 * x[0] + x[1] - 1, x[0] + 3 * x[1] + x[2] - 2, x[1] + 2 * x[2] - 3];
  for (const v of r) close(v, 0, 1e-12, 'residual');
  assert.equal(solveSPD(Float64Array.from([1, 1, 1, 1]), [1, 1], 2), null);
});

// A synthetic "head": a bumpy grid of points with one identity and one expression component
// per region, laid out like the real head.bin.
function syntheticHead() {
  const V = 120, pos = [], tris = [];
  for (let i = 0; i < V; i++) {
    const u = (i % 12) / 11 - 0.5, v = Math.floor(i / 12) / 9 - 0.5;
    pos.push(u * 0.15, 0.2 + v * 0.2, 0.1 + 0.03 * Math.cos(u * 4) * Math.cos(v * 3));
  }
  for (let i = 0; i + 13 < V; i++) if (i % 12 !== 11) tris.push(i, i + 1, i + 12);
  const regions = [
    {name: 'lower_face_region', verts: [...Array(60).keys()]},
    {name: 'tongue', verts: [...Array(20).keys()].map((k) => 60 + k)},
  ];
  const parts = [];
  let off = 0;
  const layout = {};
  const put = (key, arr, type, shape) => {
    while (off % 4) { parts.push(new Uint8Array(1)); off++; }
    const bytes = new Uint8Array(arr.buffer.slice(0));
    layout[key] = {offset: off, type, shape};
    parts.push(bytes); off += bytes.length;
  };
  put('template', Float32Array.from(pos), 'f', [V, 3]);
  put('triangles', Uint16Array.from(tris), 'H', [tris.length / 3, 3]);
  put('colours', new Uint8Array(V * 3).fill(200), 'B', [V, 3]);
  // identity: widen the face
  const id = new Int16Array(V * 3);
  for (let i = 0; i < V; i++) id[3 * i] = Math.round(pos[3 * i] * 0.2 * 32767 / 0.02);
  put('identity_scales', Float32Array.from([0.02 / 32767]), 'f', [1]);
  put('identity', id, 'h', [1, V, 3]);
  for (const r of regions) {
    const basis = new Int16Array(r.verts.length * 3);
    // non-rigid, like a mouth opening: the middle moves most, the sides barely
    r.verts.forEach((v, i) => {
      const u = (v % 12) / 11 - 0.5, k = Math.floor(v / 12);
      basis[3 * i + 1] = Math.round(-30000 * Math.cos(u * Math.PI) * (k % 2 ? 1 : 0.3));
      basis[3 * i + 2] = Math.round(12000 * Math.sin(u * 5));
    });
    put(`${r.name}_vertices`, Uint16Array.from(r.verts), 'H', [r.verts.length]);
    put(`${r.name}_scales`, Float32Array.from([0.01 / 32767]), 'f', [1]);
    put(`${r.name}_basis`, basis, 'h', [1, r.verts.length, 3]);
  }
  const landmarks = [...Array(V).keys()];
  put('landmark_vertices', Uint16Array.from(landmarks), 'H', [V]);
  const buf = new Uint8Array(off);
  let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  const info = {
    vertices: V, layout, identity_components: 1,
    regions: regions.map((r) => ({name: r.name, components: 1, vertices: r.verts.length})),
    landmark_is_tongue: landmarks.map((v) => (v >= 60 && v < 80 ? 1 : 0)),
    key_vertices: {tongue_tip: {index: 70}, nose_tip: {index: 5}, mouth_left: {index: 30},
                   mouth_right: {index: 35}, lower_lip_mid: {index: 40}, upper_lip_mid: {index: 20}},
  };
  return new Head(info, buf.buffer);
}

test('Fitter recovers a known pose and expression from projected points', () => {
  const head = syntheticHead();
  const truth = {lower: 0.8, tongue: -0.6};
  const w = new Float32Array(head.nExpr);
  w[head.regionOffset['lower_face_region']] = truth.lower;
  w[head.regionOffset['tongue']] = truth.tongue;
  const p = head.buildMesh(w).slice();
  // camera: 10 degrees yaw, scale 2000 px/m, offset (320, 260), image y down
  const a = 10 * Math.PI / 180, s = 2000;
  const pts = new Float32Array(head.V * 2);
  for (let i = 0; i < head.V; i++) {
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    pts[2 * i] = s * (Math.cos(a) * x + Math.sin(a) * z) + 320;
    pts[2 * i + 1] = -(s * y) + 260;
  }
  const fitter = new Fitter(head, {exprPrior: 0.01, tonguePrior: 0.01, idPrior: 1e6, smooth: 0, calibrationFrames: 0});
  let pose;
  for (let k = 0; k < 8; k++) pose = fitter.update(pts);   // no image size: weak perspective
  assert.ok(pose, 'pose');
  close(pose.s, s, 5, 'scale');
  close(pose.r1[0], Math.cos(a), 2e-3, 'r1.x');
  close(pose.r1[2], Math.sin(a), 2e-3, 'r1.z');
  close(head.w[head.regionOffset['lower_face_region']], truth.lower, 0.02, 'lower face');
  close(head.w[head.regionOffset['tongue']], truth.tongue, 0.02, 'tongue');
});

import {buildCalibration, classify} from '../web/js/features.js';

test('calibration picks the feature that separates the moves, and classify uses the learnt centroids', () => {
  const jitter = (i) => ((i * 37) % 11 - 5) / 50;           // deterministic small noise
  const make = (out3d, side3d, dist2d, side2d) => Array.from({length: 20}, (_, i) =>
    ({out3d: out3d + jitter(i), side3d: side3d + 3 * jitter(i + 3), dist2d: dist2d + jitter(i + 5) / 10, side2d: side2d + jitter(i + 7) / 20}));
  // side3d is noisy and barely moves; side2d moves cleanly, and its sign is reversed (mirror)
  const cal = buildCalibration({
    in: make(-9, 0, 0.2, 0), straight: make(6, 0.2, 0.9, 0),
    left: make(4, 0.5, 0.9, -0.5), right: make(4, -0.3, 0.9, 0.5),
  });
  assert.equal(cal.side.feature, 'side2d');
  assert.ok(cal.out.on > -9 && cal.out.on < 4, `out threshold ${cal.out.on}`);
  let prev = {out: false, lane: 1};
  const at = (out3d, side2d) => (prev = classify(cal, {out3d, side3d: 0, dist2d: 0.9, side2d}, prev));
  assert.equal(at(-9, 0).out, false);
  assert.deepEqual([at(4, -0.5).out, prev.lane], [true, 0]);
  assert.equal(at(4, 0.5).lane, 2);
  assert.equal(at(4, 0.02).lane, 1);
});

import {PatchModel, laneFromClass} from '../web/js/features.js';

test('PatchModel learns per-player classes and leaves far-off frames as "in"', () => {
  const proto = {in: [1, 0, 0, 0], straight: [0, 1, 0, 0], left: [0, 0, 1, 0], right: [0, 0, 0, 1]};
  const samples = {};
  let i = 0;
  for (const [c, p] of Object.entries(proto)) {
    samples[c] = Array.from({length: 20}, (_, k) => ({v: Float32Array.from(p.map((x, d) => x + ((k * 7 + d * 3) % 5) / 50)), i: i++}));
    i += 10;
  }
  const m = new PatchModel(samples);
  for (const acc of Object.values(m.selfTest())) assert.equal(acc, 1);
  assert.equal(m.predict(Float32Array.from([0.02, 0.01, 0.97, 0.03])).c, 'left');
  assert.equal(m.predict(Float32Array.from([40, -40, 40, 40])).c, 'in');     // nothing like the warm-up
  assert.deepEqual(laneFromClass('right'), {out: true, lane: 2});
  assert.deepEqual(laneFromClass('in'), {out: false, lane: null});
});
