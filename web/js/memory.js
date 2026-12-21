// Remembers what the warm-up learnt, so a returning player can start right away.
// Kept in this browser only (localStorage), never sent. It holds the learnt thresholds and the small
// mouth samples of the warm-up (24 x 18 values each), packed to one byte per value.
import {PatchModel} from './features.js';

const KEY = 'tt-tongue', VERSION = 1, CLASSES = ['in', 'straight', 'left', 'right'];

const toText = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function pack(learnt) {
  const out = {v: VERSION, method: learnt.method, cal: learnt.cal, accuracy: learnt.accuracy, weak: learnt.weak};
  if (learnt.model) {
    const {items, k, farLimit} = learnt.model, size = items[0].v.length;
    let top = 1e-6;
    for (const it of items) for (const x of it.v) top = Math.max(top, Math.abs(x));
    const data = new Int8Array(items.length * size);
    items.forEach((it, n) => it.v.forEach((x, i) => { data[n * size + i] = Math.round(127 * x / top); }));
    out.model = {k, farLimit, size, top, c: items.map((it) => CLASSES.indexOf(it.c)).join(''), i: items.map((it) => it.i), data: toText(new Uint8Array(data.buffer))};
  }
  return JSON.stringify(out);
}

export function unpack(text) {
  try {
    const o = JSON.parse(text);
    if (o?.v !== VERSION || !o.cal?.out || !o.cal?.side || (o.method === 'patch') > !!o.model) return null;
    let model = null;
    if (o.model) {
      const {k, farLimit, size, top, c, i, data} = o.model, values = new Int8Array(toBytes(data).buffer);
      if (!c.length || values.length !== c.length * size) return null;
      model = PatchModel.restore([...c].map((n, j) => ({c: CLASSES[n], i: i[j], v: Float32Array.from(values.subarray(j * size, (j + 1) * size), (x) => x * top / 127)})), k, farLimit);
    }
    return {method: o.method, cal: o.cal, accuracy: o.accuracy, weak: o.weak || [], model};
  } catch { return null; }
}

export const remembered = () => { try { return !!localStorage.getItem(KEY); } catch { return false; } };
export function remember(learnt) { try { localStorage.setItem(KEY, pack(learnt)); return true; } catch { return false; } }   // full or blocked: just not saved
export function forget() { try { localStorage.removeItem(KEY); } catch { /* nothing to forget */ } }
export function recall() {
  let text = null; try { text = localStorage.getItem(KEY); } catch { /* blocked */ }
  const learnt = text && unpack(text);
  if (text && !learnt) forget();
  return learnt || null;
}
