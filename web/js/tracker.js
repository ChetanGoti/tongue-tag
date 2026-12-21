// Face tracker: Google's GLR v4 small landmark model (729 points: face + tongue) in the browser.
// A port of the GNM Python logic (gnm/prediction/predictors):
//   - ROI = box made square (keep the larger side), expanded by 20 %, resized to 448 x 448, black padding
//   - first frame: start from the whole frame, refine the box from the points up to 3 times
//   - next frames: ROI from the previous frame's points
import {loadLiteRt, loadAndCompile, Tensor} from '../vendor/litert/core/index.js';
import {squareBox, roiFromBox, tightBox, overlap} from './roi.js';

export {squareBox, roiFromBox};

const ROI = 448;

export class Tracker {
  // Accelerator: LiteRT.js 2.6.0's WebGPU path returns wrong points for this model (tested
  // 2026-12-20, fp16 and fp32 alike), so the default is the CPU (WebAssembly + XNNPack), with
  // threads when the page is cross-origin isolated.
  static async create({wasmDir = './vendor/litert/wasm/', modelUrl = './model/glr_edge_xxs.tflite',
                       accelerator = 'wasm', threads = 0} = {}) {
    const isolated = self.crossOriginIsolated === true;
    const jspi = !isolated && typeof WebAssembly.Suspending === 'function';
    await loadLiteRt(wasmDir, isolated ? {threads: true} : jspi ? {jspi: true} : undefined);
    const numThreads = threads || Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
    const options = accelerator === 'webgpu'
        ? {accelerator, gpuOptions: {precision: 'fp32'}}
        : {accelerator: 'wasm', cpuOptions: isolated ? {numThreads} : {}};
    const model = await loadAndCompile(modelUrl, options);
    const t = new Tracker(model, accelerator, jspi);
    t.threads = isolated ? numThreads : 1;
    return t;
  }

  constructor(model, accelerator, jspi) {
    this.model = model;
    this.accelerator = accelerator;
    this.jspi = jspi;
    this.canvas = new OffscreenCanvas(ROI, ROI);
    this.ctx = this.canvas.getContext('2d', {willReadFrequently: true});
    this.ctx.imageSmoothingQuality = 'high';
    this.rgb = new Uint8Array(ROI * ROI * 3);
    this.box = null;   // tight box of the last points (source pixels)
    this.lastMs = 0;
  }

  crop(source, roi) {  // roi: square source rectangle -> 448 x 448 RGB bytes
    const c = this.ctx;
    c.fillStyle = '#000';
    c.fillRect(0, 0, ROI, ROI);
    const s = ROI / roi.w;
    c.setTransform(s, 0, 0, s, -roi.x * s, -roi.y * s);
    c.drawImage(source, 0, 0);
    c.setTransform(1, 0, 0, 1, 0, 0);
    const rgba = c.getImageData(0, 0, ROI, ROI).data;
    const rgb = this.rgb;
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
    }
    return rgb;
  }

  async runRoi(source, roi) {
    const t0 = performance.now();
    const input = new Tensor(this.crop(source, roi), [1, ROI, ROI, 3], 'uint8');
    let out;
    try {
      out = await this.model.run({image: input});
    } finally {
      input.delete();
    }
    const read = async (t) => {
      const cpu = t.accelerator === 'wasm' ? t : await t.moveTo('wasm');
      const a = new Float32Array(cpu.toTypedArray());
      cpu.delete();
      if (cpu !== t) t.delete();
      return a;
    };
    const px = await read(out['landmarks_pixel']);
    const variances = await read(out['landmarks_variances']);
    const scale = roi.w / ROI;
    const points = new Float32Array(px.length);
    for (let i = 0; i < px.length; i += 2) {
      points[i] = roi.x + px[i] * scale;
      points[i + 1] = roi.y + px[i + 1] * scale;
    }
    // Variances are in ROI pixels^2; give them in source pixels^2 as well.
    const sourceVariances = variances.map((v) => v * scale * scale);
    this.lastMs = performance.now() - t0;
    return {points, variances: sourceVariances, roiVariances: variances, roi};
  }

  // IterativeDetector: whole frame first, then up to 3 refinements.
  async detect(source, width, height, steps = 3) {
    let roi = squareBox({x: 0, y: 0, w: width, h: height});
    let result = null;
    for (let i = 0; i < steps; i++) {
      result = await this.runRoi(source, roi);
      const box = tightBox(result.points);
      if (!(box.w > 1 && box.h > 1)) return null;
      const next = roiFromBox(box);
      const iou = overlap(roi, next);
      roi = next;
      this.box = box;
      if (iou > 0.95) break;
    }
    return result;
  }

  // Video: reuse the last box; re-detect when lost. refine = run again on the fresh box (as the
  // Python DenseLandmarksProcessor does with refinement_steps=1).
  async track(source, width, height, {refine = false} = {}) {
    if (!this.box) return this.detect(source, width, height);
    let result = await this.runRoi(source, roiFromBox(this.box));
    let box = tightBox(result.points);
    if (refine && box.w > 1) {
      result = await this.runRoi(source, roiFromBox(box));
      box = tightBox(result.points);
    }
    const lost = !(box.w > 8 && box.h > 8) || box.w > 4 * this.box.w || box.w < this.box.w / 4;
    if (lost) {
      this.box = null;
      return this.detect(source, width, height);
    }
    this.box = box;
    return result;
  }
}
