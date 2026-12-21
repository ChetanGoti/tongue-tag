import test from 'node:test';
import assert from 'node:assert/strict';
import {pack, unpack} from '../web/js/memory.js';
import {PatchModel, PATCH_W, PATCH_H} from '../web/js/features.js';

const size = 2 * PATCH_W * PATCH_H;
let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const centre = Object.fromEntries(['in', 'straight', 'left', 'right'].map((c) => [c, Float32Array.from({length: size}, () => 4 * rand())]));
const near = (c) => centre[c].map((x) => x + 2.5 * rand());
const cal = {out: {feature: 'out3d', on: 1, off: 0}, side: {feature: 'side2d', left: -1, straight: 0, right: 1}};
let i = 0;
const samples = Object.fromEntries(Object.keys(centre).map((c) => [c, Array.from({length: 80}, () => ({v: near(c), i: i++}))]));
const learnt = {method: 'patch', cal, model: new PatchModel(samples), accuracy: {in: 1}, weak: []};

test('a remembered tongue reads the same as a fresh one, and is small', () => {
  const text = pack(learnt), back = unpack(text);
  assert.ok(text.length < 500e3, `${text.length} characters`);
  for (const c of Object.keys(centre)) for (let k = 0; k < 15; k++) { const v = near(c); assert.equal(back.model.predict(v).c, learnt.model.predict(v).c); assert.equal(back.model.predict(v).c, c); }
  assert.deepEqual(back.cal, cal);
});
test('a remembered tongue without samples works too', () => { const b = unpack(pack({...learnt, method: 'features', model: null})); assert.equal(b.method, 'features'); assert.equal(b.model, null); });
test('damaged or old data is ignored', () => {
  const o = JSON.parse(pack(learnt));
  for (const bad of ['', '{', 'null', '{"v":0}', JSON.stringify({...o, v: 99}), JSON.stringify({...o, model: null}), JSON.stringify({...o, model: {...o.model, data: 'AAAA'}}), JSON.stringify({...o, cal: null})]) assert.equal(unpack(bad), null, bad.slice(0, 20));
});
