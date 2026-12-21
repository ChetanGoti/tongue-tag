// Camera in, tongue features out: worker tracker + head fitter + mouth patch.
import {loadHead, Fitter} from './head.js';
import {tongueFeatures, PatchSampler} from './features.js';

const BASE = new URL('../', import.meta.url);

// Google's own copy of the model (Apache 2.0), fixed to one exact version. If that host is down,
// a copy next to the page is used when there is one (tools/setup.mjs puts it there for development).
const MODEL = {
  urls: ['https://huggingface.co/google/glr-v4/resolve/e7139c988ea7c1c6f0fc481fc0a5d7198f0f217a/v4_0/tflite/glr_head_small/model.tflite',
         new URL('model/glr_edge_xxs.tflite', BASE).href],
  bytes: 33359088,
  sha256: '3bc19356b095dd4973e9781c771eb0838787f7dc5c3e1544b56c7670d01cb174',
};
const STALLED = 20000;     // give up on a host that sends nothing for this long

async function isModel(buffer) {
  if (buffer.byteLength !== MODEL.bytes) return false;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') === MODEL.sha256;
}

async function download(url, onProgress) {
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), STALLED);
  try {
    const res = await fetch(url, {signal: stop.signal, credentials: 'omit', referrerPolicy: 'no-referrer'});
    if (!res.ok) throw new Error(`answer ${res.status}`);
    const all = new Uint8Array(MODEL.bytes); let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (got + value.length > all.length) throw new Error('unexpected file');
      all.set(value, got); got += value.length; onProgress(got, MODEL.bytes);
      clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALLED);
    }
    if (got !== MODEL.bytes || !await isModel(all.buffer)) throw new Error('unexpected file');
    return all.buffer;
  } finally { clearTimeout(timer); }
}

// The model is kept in the browser, so it is downloaded once per device, not once per visit.
async function getModel(onProgress) {
  const key = new URL('model/' + MODEL.sha256, BASE).href;
  const store = await globalThis.caches?.open('face-model').catch(() => null);
  const kept = await store?.match(key).then((r) => r?.arrayBuffer()).catch(() => null);
  if (kept && await isModel(kept)) { onProgress(MODEL.bytes, MODEL.bytes); return kept; }
  for (const url of MODEL.urls) {
    try {
      const model = await download(url, onProgress);
      try {
        for (const old of await store.keys()) await store.delete(old);
        await store.put(key, new Response(model.slice(0)));
      } catch { /* private window or full disk: it still works, just not saved */ }
      return model;
    } catch (e) { console.warn(`Face model from ${new URL(url).host}: ${e.message}`); }
  }
  throw new Error('the face model could not be downloaded. Check your connection, or play without the camera.');
}

export class Face {
  static async load(onProgress = () => {}) {
    const [model, head] = await Promise.all([getModel(onProgress), loadHead()]);
    const face = new Face(head);
    await face.startWorker(model);
    return face;
  }

  constructor(head) {
    this.head = head; this.fitter = new Fitter(head); this.sampler = new PatchSampler();
    head.buildMesh();
    const near = (v) => this.nearestLandmark(v);
    this.corners = [near(head.key.mouth_left), near(head.key.mouth_right)];
    this.waiting = new Map(); this.nextId = 1; this.misses = 0; this.times = []; this.stopped = true;
  }

  nearestLandmark(vertex) {
    const {head, fitter} = this, T = head.template;
    let best = 0, bd = Infinity;
    for (let j = 0; j < fitter.L; j++) {
      const v = head.landmarkVertices[j];
      const d = (T[3 * v] - T[3 * vertex]) ** 2 + (T[3 * v + 1] - T[3 * vertex + 1]) ** 2 + (T[3 * v + 2] - T[3 * vertex + 2]) ** 2;
      if (d < bd) { bd = d; best = j; }
    }
    return best;
  }

  startWorker(model) {
    return new Promise((resolve, reject) => {
      const w = this.worker = new Worker(new URL('tracker-worker.js', import.meta.url));
      const slow = setTimeout(() => { w.terminate(); reject(new Error('it took too long. Try again.')); }, 40000);
      w.onerror = (e) => reject(new Error(e.message || 'The face tracker could not start.'));
      w.onmessage = ({data}) => {
        if (data.type === 'ready') { clearTimeout(slow); this.threads = data.threads; resolve(); return; }
        const wait = this.waiting.get(data.id);
        this.waiting.delete(data.id);
        if (data.type === 'error') (wait ? wait.reject : reject)(new Error(data.message));
        else wait?.resolve(data);
      };
      w.postMessage({type: 'load', base: BASE.href, model}, [model]);
    });
  }

  ask(bitmap) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, {resolve, reject});
      this.worker.postMessage({type: 'track', id, bitmap}, [bitmap]);
    });
  }

  get fps() {
    const now = performance.now();
    while (this.times.length && now - this.times[0] > 2000) this.times.shift();
    return this.times.length / 2;
  }

  static camera() {
    return navigator.mediaDevices.getUserMedia(
      {video: {width: {ideal: 640}, height: {ideal: 480}, frameRate: {ideal: 30}, facingMode: 'user'}, audio: false});
  }

  async attach(video, stream) {
    this.video = video; this.stream = stream;
    video.srcObject = stream;
    await video.play();
    stream.getVideoTracks()[0].addEventListener('ended', () => this.onCameraLost?.());
  }

  stop() {
    this.stopped = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.video) this.video.srcObject = null;
  }

  // onFrame({features, patch, pose, points}) or onFrame(null) when there is no face.
  async run(onFrame) {
    const {video, fitter, head, sampler} = this;
    const mine = this.runId = (this.runId || 0) + 1;      // a newer run() retires this loop
    this.stopped = false;
    const nextFrame = () => new Promise((r) => (video.requestVideoFrameCallback
      ? video.requestVideoFrameCallback(() => r()) : requestAnimationFrame(() => r())));
    let ready = nextFrame();
    while (!this.stopped && mine === this.runId) {
      await ready;
      if (this.stopped || mine !== this.runId) break;
      ready = nextFrame();
      if (video.readyState < 2) continue;
      const r = await this.ask(await createImageBitmap(video));
      const w = r.bitmap.width, h = r.bitmap.height;
      const pose = r.points ? fitter.update(r.points, w, h) : null;
      if (!pose) {
        r.bitmap.close();
        if (++this.misses > 10) { this.worker.postMessage({type: 'reset'}); fitter.reset(); this.misses = 0; }
        onFrame(null);
        continue;
      }
      this.misses = 0;
      head.buildMesh();
      const p = r.points, [a, b] = this.corners;
      const patch = sampler.sample(r.bitmap, [p[2 * a], p[2 * a + 1]], [p[2 * b], p[2 * b + 1]]);
      r.bitmap.close();
      this.times.push(performance.now());
      onFrame({features: tongueFeatures(head, fitter), patch, pose, points: p});
    }
  }
}
