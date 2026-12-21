// Runs the face model off the main thread, so the game keeps drawing while a camera frame is
// being read (about 36 ms a frame). A classic worker: LiteRT.js loads its WebAssembly with
// importScripts, which module workers don't have.
//
// The runtime starts its helper threads from this same file, under the name "em-pthread":
// those copies only load the runtime, which then sets its own message handler.
const THREADED = '../vendor/litert/wasm/litert_wasm_threaded_internal.js';
let tracker = null, busy = Promise.resolve();

async function load({base, model}) {
  const {Tracker} = await import(new URL('js/tracker.js', base));
  const wasmDir = new URL('vendor/litert/wasm/', base).href;
  // In a worker the runtime would look for its files next to this script; tell it where they are.
  self.Module = {locateFile: (f) => wasmDir + f};
  tracker = await Tracker.create({wasmDir, modelUrl: new Uint8Array(model)});
  postMessage({type: 'ready', threads: tracker.threads});
}

async function track({id, bitmap}) {
  const r = await tracker.track(bitmap, bitmap.width, bitmap.height);
  postMessage({type: 'points', id, points: r ? r.points : null, ms: tracker.lastMs, bitmap}, [bitmap]);
}

if (self.name === 'em-pthread') importScripts(THREADED);
else onmessage = ({data}) => {
  busy = busy.then(() => (data.type === 'load' ? load(data) : data.type === 'reset' ? void (tracker.box = null) : track(data)))
    .catch((e) => postMessage({type: 'error', id: data.id, message: String(e?.message || e)}));
};
