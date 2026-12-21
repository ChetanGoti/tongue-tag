import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {removeKey, findPieces} from '../tools/art-pieces.mjs';

function sheet(key, blobs, w = 300, h = 200) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([...key, 255], 4 * i);
  for (const [x0, y0, bw, bh, c] of blobs) for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) px.set([...c, 255], 4 * (y * w + x));
  return {w, h, px};
}
test('a sheet with an off-key background is cut into pieces in reading order', () => {
  const img = sheet([246, 12, 240], [[200, 20, 60, 50, [90, 160, 60]], [20, 30, 60, 50, [80, 150, 60]], [30, 120, 50, 50, [240, 200, 60]], [80, 40, 8, 12, [20, 20, 20]]]);
  removeKey(img, '#ff00ff');
  assert.equal(img.px[3], 0);
  const p = findPieces(img, 3, 0);
  assert.deepEqual(p.map((b) => [b.x, b.y]), [[22, 32], [202, 22], [32, 122]]);
  assert.equal(p[0].w, 64, 'the loose bit joined its neighbour');
});
test('green, yellow, white and pink art survive their key colours', () => {
  const solid = (key, hex, c) => { const img = sheet(key, [[100, 50, 80, 80, c]]); removeKey(img, hex); return [...img.px.slice(4 * (90 * 300 + 140), 4 * (90 * 300 + 140) + 4)]; };
  for (const c of [[96, 160, 60], [250, 205, 60], [245, 245, 240], [30, 25, 30]]) assert.deepEqual(solid([255, 0, 255], '#ff00ff', c).slice(0, 3).map((v, i) => Math.abs(v - c[i]) < 6), [true, true, true], String(c));
  for (const c of [[232, 110, 150], [200, 225, 150], [240, 170, 100], [250, 246, 240], [40, 130, 40]]) { const o = solid([0, 0, 255], '#0000ff', c); assert.equal(o[3], 255); assert.ok(Math.abs(o[0] - c[0]) < 6 && Math.abs(o[2] - c[2]) < 45, String(c)); }
});
test('a wrong background is refused with a reason', () => { assert.throws(() => removeKey(sheet([255, 255, 255], []), '#0000ff'), /background is rgb\(255, 255, 255\)/); });
test('every requested picture is on the request page, and the other way round', {skip: !existsSync(new URL('../art/requests.html', import.meta.url))}, () => {
  const {about, ...slots} = JSON.parse(readFileSync(new URL('../art/slots.json', import.meta.url)));
  const page = readFileSync(new URL('../art/requests.html', import.meta.url), 'utf8');
  assert.deepEqual([...page.matchAll(/data-slot="([^"]+)"/g)].map((m) => m[1]).sort(), Object.keys(slots).sort());
});
