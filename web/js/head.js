// GNM head in the browser: loads the compact head (tools/export_head.py), builds the mesh from
// identity + expression values, and fits those values to the tracker's 2D points every frame.
//
// Fit (weak-perspective camera, image y flipped up):
//   q_j ~ s * R2 * (X0_j + Id_j * beta + D_j * w) + b      for each landmark j (a mesh vertex)
//   1. pose:  weighted affine fit of the current 3D points to q, made a scaled rotation
//   2. shape: ridge least squares for [beta, w]. J^T C J = s^2 (G - sum_ab r3_a r3_b H_ab) with
//             G, H precomputed once (weights are fixed per landmark group), so a frame costs
//             little more than one small Cholesky solve.
//   Identity (beta) is solved during the first frames, then frozen.

export async function loadHead(base = './data/') {
  const [info, buf] = await Promise.all([
    fetch(base + 'head.json').then((r) => r.json()),
    fetch(base + 'head.bin').then((r) => r.arrayBuffer()),
  ]);
  return new Head(info, buf);
}

const TYPED = {f: Float32Array, H: Uint16Array, h: Int16Array, B: Uint8Array};

function view(buf, layout, key) {
  const e = layout[key];
  const n = e.shape.reduce((a, b) => a * b, 1);
  return new TYPED[e.type](buf, e.offset, n);
}

function dequantise(q, scales, perComponent) {
  const out = new Float32Array(q.length);
  for (let k = 0; k < scales.length; k++) {
    const s = scales[k], o = k * perComponent;
    for (let i = 0; i < perComponent; i++) out[o + i] = q[o + i] * s;
  }
  return out;
}

export class Head {
  constructor(info, buf) {
    const L = info.layout;
    this.info = info;
    this.V = info.vertices;
    this.template = view(buf, L, 'template');
    this.triangles = view(buf, L, 'triangles');
    this.colours = view(buf, L, 'colours');
    this.nId = info.identity_components;
    this.identity = dequantise(view(buf, L, 'identity'), view(buf, L, 'identity_scales'), this.V * 3);
    this.regions = [];
    let offset = 0;
    for (const r of info.regions) {
      const verts = view(buf, L, `${r.name}_vertices`);
      const basis = dequantise(view(buf, L, `${r.name}_basis`), view(buf, L, `${r.name}_scales`), verts.length * 3);
      this.regions.push({name: r.name, K: r.components, verts, basis, offset});
      offset += r.components;
    }
    this.nExpr = offset;
    this.regionOffset = Object.fromEntries(this.regions.map((r) => [r.name, r.offset]));
    this.landmarkVertices = view(buf, L, 'landmark_vertices');
    this.landmarkIsTongue = Uint8Array.from(info.landmark_is_tongue);
    this.key = Object.fromEntries(Object.entries(info.key_vertices).map(([k, v]) => [k, v.index]));
    this.beta = new Float32Array(this.nId);
    this.w = new Float32Array(this.nExpr);
    this.positions = new Float32Array(this.V * 3);
    this.neutral = new Float32Array(this.V * 3);
    this.updateNeutral();
  }

  updateNeutral() {  // template + identity
    const n = this.neutral, V3 = this.V * 3;
    n.set(this.template);
    for (let i = 0; i < this.nId; i++) {
      const b = this.beta[i];
      if (!b) continue;
      const o = i * V3, B = this.identity;
      for (let v = 0; v < V3; v++) n[v] += b * B[o + v];
    }
  }

  // Mesh positions for the current beta (via neutral) and expression w.
  buildMesh(w = this.w) {
    const p = this.positions;
    p.set(this.neutral);
    for (const r of this.regions) {
      const n3 = r.verts.length * 3;
      for (let k = 0; k < r.K; k++) {
        const wk = w[r.offset + k];
        if (Math.abs(wk) < 1e-4) continue;
        const o = k * n3, B = r.basis, verts = r.verts;
        for (let i = 0, j = 0; i < verts.length; i++, j += 3) {
          const v = verts[i] * 3;
          p[v] += wk * B[o + j]; p[v + 1] += wk * B[o + j + 1]; p[v + 2] += wk * B[o + j + 2];
        }
      }
    }
    return p;
  }

  // Tongue signals from the built mesh (call after buildMesh), millimetres in the head frame:
  //   out: how far the tongue's front-most point is past the lower lip (> 0 = sticking out)
  //   side: + toward the person's left (on a mirrored screen: the left side)
  //   up: + above the mouth centre
  tongueSignals(p = this.positions) {
    if (!this.tongueVerts) this.tongueVerts = this.regions.find((r) => r.name === 'tongue').verts;
    const lip = this.key.lower_lip_mid * 3, ml = this.key.mouth_left * 3, mr = this.key.mouth_right * 3;
    const cx = (p[ml] + p[mr]) / 2, cy = (p[ml + 1] + p[mr + 1]) / 2;
    // From one camera a tongue sticking forward and one hanging down look alike, so "out" is
    // measured along forward-and-down (0, -0.6, 0.8) from the lower lip.
    const ly = p[lip + 1], lz = p[lip + 2];
    const reach = [];
    for (const v of this.tongueVerts) reach.push(-0.6 * (p[3 * v + 1] - ly) + 0.8 * (p[3 * v + 2] - lz));
    const sorted = reach.slice().sort((a, b) => b - a);
    const cut = sorted[11];
    let bx = 0, by = 0, n = 0, i = 0;
    for (const v of this.tongueVerts) {   // the 12 farthest-out tongue points give the direction
      if (reach[i++] >= cut) { bx += p[3 * v]; by += p[3 * v + 1]; n++; }
    }
    return {out: sorted[0] * 1000, side: (bx / n - cx) * 1000, up: (by / n - cy) * 1000};
  }

  // Displacement of one vertex from expression w (metres, head frame).
  vertexOffset(vertex, w = this.w) {
    const d = [0, 0, 0];
    for (const r of this.regions) {
      const i = indexIn(r.verts, vertex);
      if (i < 0) continue;
      const n3 = r.verts.length * 3;
      for (let k = 0; k < r.K; k++) {
        const wk = w[r.offset + k];
        d[0] += wk * r.basis[k * n3 + 3 * i];
        d[1] += wk * r.basis[k * n3 + 3 * i + 1];
        d[2] += wk * r.basis[k * n3 + 3 * i + 2];
      }
    }
    return d;
  }
}

function indexIn(sorted, value) {  // binary search in a sorted Uint16Array
  let lo = 0, hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] === value) return mid;
    if (sorted[mid] < value) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
}

// ---- fitter ---------------------------------------------------------------------------------

export class Fitter {
  constructor(head, opts = {}) {
    this.head = head;
    this.opt = Object.assign({
      tongueWeight: 2.0,       // tongue points count more: they drive the game
      exprPrior: 40.0,         // ridge on expression values (all assume ~unit spread)
      tonguePrior: 10.0,
      idPrior: 400.0,
      smooth: 6.0,             // pull toward last frame's values (temporal smoothing)
      calibrationFrames: 45,
    }, opts);
    const L = head.landmarkVertices.length;
    this.L = L;
    this.n = head.nId + head.nExpr;      // unknowns: [beta | w]
    this.frames = 0;
    this.pose = null;
    // Per landmark: neutral (template) position, and the non-zero basis columns.
    const nId = head.nId, V3 = head.V * 3;
    this.weights = new Float32Array(L);
    this.cols = [];                       // cols[j] = Int32Array of unknown indices
    this.vals = [];                       // vals[j] = Float32Array (3 per column)
    for (let j = 0; j < L; j++) {
      const v = head.landmarkVertices[j];
      this.weights[j] = head.landmarkIsTongue[j] ? this.opt.tongueWeight : 1.0;
      const cols = [], vals = [];
      for (let i = 0; i < nId; i++) {
        const o = i * V3 + 3 * v;
        cols.push(i); vals.push(head.identity[o], head.identity[o + 1], head.identity[o + 2]);
      }
      for (const r of head.regions) {
        const idx = indexIn(r.verts, v);
        if (idx < 0) continue;
        const n3 = r.verts.length * 3;
        for (let k = 0; k < r.K; k++) {
          const o = k * n3 + 3 * idx;
          const x = r.basis[o], y = r.basis[o + 1], z = r.basis[o + 2];
          if (x === 0 && y === 0 && z === 0) continue;
          cols.push(nId + r.offset + k); vals.push(x, y, z);
        }
      }
      this.cols.push(Int32Array.from(cols));
      this.vals.push(Float32Array.from(vals));
    }
    // Precomputed Gram blocks: H[a*3+b][k][l] = sum_j c_j d_jk[a] d_jl[b]
    const n = this.n;
    this.H = Array.from({length: 9}, () => new Float64Array(n * n));
    for (let j = 0; j < L; j++) {
      const c = this.weights[j], cols = this.cols[j], vals = this.vals[j], m = cols.length;
      for (let p = 0; p < m; p++) {
        const k = cols[p], dk = 3 * p;
        for (let q = 0; q < m; q++) {
          const l = cols[q], dl = 3 * q, kl = k * n + l;
          for (let a = 0; a < 3; a++) {
            const ca = c * vals[dk + a];
            if (ca === 0) continue;
            const Ha = a * 3;
            this.H[Ha][kl] += ca * vals[dl];
            this.H[Ha + 1][kl] += ca * vals[dl + 1];
            this.H[Ha + 2][kl] += ca * vals[dl + 2];
          }
        }
      }
    }
    this.A = new Float64Array(n * n);
    this.rhs = new Float64Array(n);
    this.x = new Float64Array(n);
    this.X = new Float32Array(L * 3);    // current 3D landmark positions (head frame)
    this.prior = new Float64Array(n);
    const tongueStart = nId + head.regionOffset['tongue'];
    const tongueEnd = tongueStart + head.regions.find((r) => r.name === 'tongue').K;
    for (let k = 0; k < n; k++) {
      this.prior[k] = k < nId ? this.opt.idPrior : (k >= tongueStart && k < tongueEnd ? this.opt.tonguePrior : this.opt.exprPrior);
    }
  }

  reset() {
    this.frames = 0;
    this.pose = null;
    this.x.fill(0);
    this.head.beta.fill(0);
    this.head.w.fill(0);
    this.head.updateNeutral();
  }

  landmarks3d() {
    const h = this.head, X = this.X, x = this.x, V = h.landmarkVertices, T = h.template;
    for (let j = 0; j < this.L; j++) {
      const v = V[j] * 3;
      let px = T[v], py = T[v + 1], pz = T[v + 2];
      const cols = this.cols[j], vals = this.vals[j];
      for (let p = 0; p < cols.length; p++) {
        const c = x[cols[p]];
        if (c === 0) continue;
        px += c * vals[3 * p]; py += c * vals[3 * p + 1]; pz += c * vals[3 * p + 2];
      }
      X[3 * j] = px; X[3 * j + 1] = py; X[3 * j + 2] = pz;
    }
    return X;
  }

  // Weighted affine fit (face points only) -> scale s, rotation R (rows r1 r2 r3), offset b.
  fitPose(q) {
    const X = this.landmarks3d();
    const M = new Float64Array(16), bx = new Float64Array(4), by = new Float64Array(4);
    for (let j = 0; j < this.L; j++) {
      if (this.head.landmarkIsTongue[j]) continue;
      const c = this.weights[j];
      const u = [X[3 * j], X[3 * j + 1], X[3 * j + 2], 1];
      for (let a = 0; a < 4; a++) {
        for (let b = 0; b < 4; b++) M[a * 4 + b] += c * u[a] * u[b];
        bx[a] += c * u[a] * q[2 * j];
        by[a] += c * u[a] * q[2 * j + 1];
      }
    }
    const sx = solveSPD(M.slice(), bx, 4), sy = solveSPD(M, by, 4);
    if (!sx || !sy) return null;
    let r1 = [sx[0], sx[1], sx[2]], r2 = [sy[0], sy[1], sy[2]];
    const s1 = Math.hypot(...r1), s2 = Math.hypot(...r2);
    r1 = r1.map((v) => v / s1);
    const d = r1[0] * r2[0] + r1[1] * r2[1] + r1[2] * r2[2];
    r2 = [r2[0] - d * r1[0], r2[1] - d * r1[1], r2[2] - d * r1[2]];
    const n2 = Math.hypot(...r2);
    r2 = r2.map((v) => v / n2);
    const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
    const s = (s1 + s2) / 2;
    // offset with the scaled rotation fixed
    let cx = 0, cy = 0, cw = 0;
    for (let j = 0; j < this.L; j++) {
      if (this.head.landmarkIsTongue[j]) continue;
      const c = this.weights[j], X0 = X[3 * j], X1 = X[3 * j + 1], X2 = X[3 * j + 2];
      cx += c * (q[2 * j] - s * (r1[0] * X0 + r1[1] * X1 + r1[2] * X2));
      cy += c * (q[2 * j + 1] - s * (r2[0] * X0 + r2[1] * X1 + r2[2] * X2));
      cw += c;
    }
    return {s, r1, r2, r3, b: [cx / cw, cy / cw]};
  }

  fitShape(q, pose, solveIdentity) {
    const {s, r1, r2, r3, b} = pose;
    const n = this.n, nId = this.head.nId;
    const lo = solveIdentity ? 0 : nId;     // unknowns solved this frame: [lo, n)
    const m = n - lo;
    const A = this.A, rhs = this.rhs, H = this.H, G0 = H[0], G4 = H[4], G8 = H[8];
    const s2 = s * s;
    const rr = [r3[0] * r3[0], r3[0] * r3[1], r3[0] * r3[2], r3[1] * r3[0], r3[1] * r3[1], r3[1] * r3[2],
                r3[2] * r3[0], r3[2] * r3[1], r3[2] * r3[2]];
    for (let k = lo; k < n; k++) {
      for (let l = lo; l < n; l++) {
        const kl = k * n + l;
        let v = G0[kl] + G4[kl] + G8[kl];
        for (let ab = 0; ab < 9; ab++) v -= rr[ab] * H[ab][kl];
        A[(k - lo) * m + (l - lo)] = s2 * v;
      }
    }
    // rhs = s * sum_j c_j d_jk . (R2^T e_j), e_j = q_j - (s R2 X0_j + b); X0 = template (+ frozen beta)
    rhs.fill(0, 0, m);
    const h = this.head, V = h.landmarkVertices, T = solveIdentity ? h.template : h.neutral;
    for (let j = 0; j < this.L; j++) {
      const v = V[j] * 3, X0 = T[v], X1 = T[v + 1], X2 = T[v + 2];
      const ex = q[2 * j] - (s * (r1[0] * X0 + r1[1] * X1 + r1[2] * X2) + b[0]);
      const ey = q[2 * j + 1] - (s * (r2[0] * X0 + r2[1] * X1 + r2[2] * X2) + b[1]);
      const c = this.weights[j] * s;
      const u0 = c * (r1[0] * ex + r2[0] * ey), u1 = c * (r1[1] * ex + r2[1] * ey), u2 = c * (r1[2] * ex + r2[2] * ey);
      const cols = this.cols[j], vals = this.vals[j];
      for (let p = 0; p < cols.length; p++) {
        const k = cols[p];
        if (k < lo) continue;
        rhs[k - lo] += vals[3 * p] * u0 + vals[3 * p + 1] * u1 + vals[3 * p + 2] * u2;
      }
    }
    // When identity is frozen, the frozen part is already in `neutral`, so the identity columns
    // are excluded (lo = nId) and T = neutral above.
    const smooth = this.frames > 0 ? this.opt.smooth : 0;
    // Scale the priors with the data term so they behave the same at any face size.
    const unit = s2 * 1e-6;
    for (let k = lo; k < n; k++) {
      const i = k - lo;
      A[i * m + i] += unit * (this.prior[k] + smooth);
      rhs[i] += unit * smooth * this.x[k];
    }
    const sol = solveSPD(A, rhs, m);
    if (!sol) return false;
    for (let k = lo; k < n; k++) this.x[k] = sol[k - lo];
    return true;
  }

  // points: Float32Array of 729 (x, y) image pixels; width, height: image size.
  // Perspective is handled POSIT-style: each observation is moved to where a weak-perspective
  // camera would see it, using the current depth of its 3D point (focal length = longer image
  // side, as Google's fitter assumes). Returns the pose, or null when it fails.
  update(points, width, height) {
    const L = this.L, raw = new Float64Array(2 * L), q = new Float64Array(2 * L);
    for (let j = 0; j < L; j++) { raw[2 * j] = points[2 * j]; raw[2 * j + 1] = -points[2 * j + 1]; }
    q.set(raw);
    const f = Math.max(width || 0, height || 0);
    const cx = (width || 0) / 2, cy = -(height || 0) / 2;
    const calibrating = this.frames < this.opt.calibrationFrames;
    let pose = null;
    const rounds = f > 0 ? 3 : 2;
    for (let it = 0; it < rounds; it++) {
      if (it > 0 && f > 0 && pose) {
        const X = this.landmarks3d(), r3 = pose.r3, k0 = pose.s / f;
        for (let j = 0; j < L; j++) {
          const k = 1 - k0 * (r3[0] * X[3 * j] + r3[1] * X[3 * j + 1] + r3[2] * X[3 * j + 2]);
          q[2 * j] = cx + (raw[2 * j] - cx) * k;
          q[2 * j + 1] = cy + (raw[2 * j + 1] - cy) * k;
        }
      }
      pose = this.fitPose(q);
      if (!pose) return null;
      if (!this.fitShape(q, pose, calibrating)) return null;
    }
    const h = this.head, nId = h.nId;
    for (let i = 0; i < nId; i++) h.beta[i] = this.x[i];
    for (let k = 0; k < h.nExpr; k++) h.w[k] = this.x[nId + k];
    if (calibrating) h.updateNeutral();
    this.frames++;
    this.pose = pose;
    this.q = q;
    return pose;
  }
}

// Cholesky solve of an n x n symmetric positive-definite system (A is overwritten).
export function solveSPD(A, b, n) {
  for (let j = 0; j < n; j++) {
    let d = A[j * n + j];
    for (let k = 0; k < j; k++) d -= A[j * n + k] * A[j * n + k];
    if (!(d > 1e-12)) return null;
    d = Math.sqrt(d);
    A[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let v = A[i * n + j];
      for (let k = 0; k < j; k++) v -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = v / d;
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = b[i];
    for (let k = 0; k < i; k++) v -= A[i * n + k] * y[k];
    y[i] = v / A[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let v = y[i];
    for (let k = i + 1; k < n; k++) v -= A[k * n + i] * y[k];
    y[i] = v / A[i * n + i];
  }
  return y;
}
