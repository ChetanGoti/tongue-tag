// Pixel work for tools/art.mjs. img = {w, h, px} with RGBA bytes.

// Makes the flat key colour transparent. The real background colour is read from the picture's
// border, because image models rarely hit the exact value. Edges fade and lose the key's tint.
export function removeKey(img, keyHex) {
  const {w, h, px} = img, want = [1, 3, 5].map((i) => parseInt(keyHex.slice(i, i + 2), 16));
  const border = [[], [], []];
  const take = (x, y) => { const i = 4 * (y * w + x); for (let c = 0; c < 3; c++) border[c].push(px[i + c]); };
  for (let x = 0; x < w; x += 3) { take(x, 1); take(x, h - 2); }
  for (let y = 0; y < h; y += 3) { take(1, y); take(w - 2, y); }
  const key = border.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
  const off = Math.hypot(...key.map((v, c) => v - want[c]));
  if (off > 130) throw new Error(`the background is rgb(${key.join(', ')}), not the flat ${keyHex} it should be.`);
  // "keyness": how much a pixel leans to the key's strong channels over its weak ones
  const strong = [0, 1, 2].filter((c) => want[c] > 127), weak = [0, 1, 2].filter((c) => want[c] <= 127);
  const lean = (r) => Math.min(...strong.map((c) => r[c])) - Math.max(...weak.map((c) => r[c]));
  const full = lean(key);
  for (let i = 0; i < px.length; i += 4) {
    const p = [px[i], px[i + 1], px[i + 2]], l = lean(p);
    const share = Math.max(0, Math.min(1, l / full));                // how much background shows through
    const near = Math.hypot(p[0] - key[0], p[1] - key[1], p[2] - key[2]);
    if (near < 40 || share > 0.88) { px[i + 3] = 0; continue; }
    if (share > 0.32) {                                               // an edge: unmix it
      const a = 1 - (share - 0.32) / 0.56 * 0.999;
      px[i + 3] = Math.round(px[i + 3] * a);
    }
    if (l > 0) for (const c of strong) px[i + c] = Math.max(0, p[c] - l);   // take the tint out
  }
  // shave two pixels off every edge: that is where the key colour still mixes in
  for (let pass = 0; pass < 2; pass++) {
    const a = new Uint8Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = px[4 * i + 3];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      px[4 * i + 3] = Math.min(a[i], x ? a[i - 1] : 0, x < w - 1 ? a[i + 1] : 0, y ? a[i - w] : 0, y < h - 1 ? a[i + w] : 0);
    }
  }
}

// Finds separate pieces, biggest `expected` first, and returns their boxes in reading order.
// Small loose bits (antennae, sparkles) join the piece they are nearest to.
export function findPieces(img, expected, pad = 3) {
  const {w, h, px} = img, seen = new Uint8Array(w * h), stack = new Int32Array(w * h), all = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || px[4 * s + 3] < 40) continue;
    let n = 0, top = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const i = stack[--top], x = i % w, y = (i - x) / w; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]]) if (ok && !seen[j] && px[4 * j + 3] >= 40) { seen[j] = 1; stack[top++] = j; }
    }
    if (n > w * h * 0.00002) all.push({n, x0, x1, y0, y1});
  }
  all.sort((a, b) => b.n - a.n);
  const main = all.filter((p) => p.n > w * h * 0.002);
  if (main.length < expected) return main.map(box);
  if (main.length > expected && main[expected].n > main[expected - 1].n * 0.5) return main.map(box);     // too many real pieces
  const keep = main.slice(0, expected).map((p) => ({...p}));
  const gap = (a, b) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
  for (const bit of all.filter((p) => !main.slice(0, expected).includes(p))) {
    const near = keep.reduce((m, k) => (gap(bit, k) < gap(bit, m) ? k : m));
    if (gap(bit, near) < Math.max(w, h) * 0.02) Object.assign(near, {x0: Math.min(near.x0, bit.x0), x1: Math.max(near.x1, bit.x1), y0: Math.min(near.y0, bit.y0), y1: Math.max(near.y1, bit.y1)});
  }
  // rows: pieces whose middles are within half a height of each other
  keep.sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1);
  const rows = [];
  for (const p of keep) {
    const mid = (p.y0 + p.y1) / 2, row = rows.find((r) => Math.abs(r.mid - mid) < 0.5 * Math.min(r.height, p.y1 - p.y0) || (mid > r.y0 && mid < r.y1));
    if (row) row.list.push(p); else rows.push({mid, height: p.y1 - p.y0, y0: p.y0, y1: p.y1, list: [p]});
  }
  return rows.flatMap((r) => r.list.sort((a, b) => a.x0 - b.x0)).map(box);
  function box(p) {
    const x = Math.max(0, p.x0 - pad), y = Math.max(0, p.y0 - pad);
    return {x, y, w: Math.min(w, p.x1 + pad + 1) - x, h: Math.min(h, p.y1 + pad + 1) - y};
  }
}
