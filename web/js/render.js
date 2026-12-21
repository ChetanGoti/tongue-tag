// Minimal WebGL2 renderer for the GNM head: per-vertex colours, normals recomputed each frame,
// head pose applied as a rotation, mirrored so it moves like the viewer's reflection.

const VS = `#version 300 es
in vec3 aPos; in vec3 aNormal; in vec3 aColour;
uniform mat3 uRot; uniform vec3 uCentre; uniform mat4 uProj; uniform float uMirror;
out vec3 vNormal; out vec3 vColour; out vec3 vView;
void main() {
  vec3 p = uRot * (aPos - uCentre);
  vec3 n = uRot * aNormal;
  p.x *= uMirror; n.x *= uMirror;
  vec3 eye = p + vec3(0.0, 0.0, -0.95);
  vView = -eye; vNormal = n; vColour = aColour;
  gl_Position = uProj * vec4(eye, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec3 vNormal; in vec3 vColour; in vec3 vView;
out vec4 outColour;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vView);
  if (dot(n, v) < 0.0) n = -n;
  vec3 key = normalize(vec3(0.45, 0.6, 0.75));
  vec3 fill = normalize(vec3(-0.6, 0.1, 0.5));
  float diff = max(dot(n, key), 0.0) * 0.75 + max(dot(n, fill), 0.0) * 0.25 + 0.22;
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.35;
  vec3 h = normalize(key + v);
  float spec = pow(max(dot(n, h), 0.0), 40.0) * 0.18;
  vec3 c = vColour * diff + vec3(0.55, 0.75, 1.0) * rim + vec3(spec);
  outColour = vec4(c, 1.0);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

const CLAY = [0.84, 0.5, 0.36];      // terracotta, as in the concept pictures

export class HeadRenderer {
  constructor(canvas, head) {
    const gl = canvas.getContext('webgl2', {antialias: true, preserveDrawingBuffer: true, alpha: true});
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl; this.canvas = canvas; this.head = head;
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    this.prog = prog;
    this.u = Object.fromEntries(['uRot', 'uCentre', 'uProj', 'uMirror'].map((n) => [n, gl.getUniformLocation(prog, n)]));
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const attrib = (name, data, size, type, norm, usage) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      const loc = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, norm, 0, 0);
      return buf;
    };
    this.posBuf = attrib('aPos', head.positions, 3, gl.FLOAT, false, gl.DYNAMIC_DRAW);
    this.normals = new Float32Array(head.V * 3);
    this.nrmBuf = attrib('aNormal', this.normals, 3, gl.FLOAT, false, gl.DYNAMIC_DRAW);
    const colours = new Float32Array(head.V * 3);
    for (let i = 0; i < colours.length; i += 3) {
      const [r, g, b] = head.colours.subarray(i, i + 3);
      const skin = r === 206 && g === 198 && b === 214;   // the model's plain skin grey
      colours.set(skin ? CLAY : [r / 255, g / 255, b / 255], i);
    }
    attrib('aColour', colours, 3, gl.FLOAT, false, gl.STATIC_DRAW);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, head.triangles, gl.STATIC_DRAW);
    this.count = head.triangles.length;
    gl.bindVertexArray(null);
    // Centre of the face (between nose tip and chin), from the template.
    const t = head.template, k = head.key.nose_tip * 3;
    this.centre = [t[k], t[k + 1] - 0.005, t[k + 2] - 0.09];
  }

  computeNormals(p) {
    const n = this.normals, tri = this.head.triangles;
    n.fill(0);
    for (let i = 0; i < tri.length; i += 3) {
      const a = tri[i] * 3, b = tri[i + 1] * 3, c = tri[i + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
      n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
      n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
    }
  }

  // rot: rows r1 r2 r3 (head frame -> camera, y up), or null for a front view.
  draw(positions, rot, {mirror = true, zoom = 1.0} = {}) {
    const gl = this.gl, c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(c.clientWidth * dpr) || c.width, h = Math.round(c.clientHeight * dpr) || c.height;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.computeNormals(positions);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nrmBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.normals);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.prog);
    const r = rot || {r1: [1, 0, 0], r2: [0, 1, 0], r3: [0, 0, 1]};
    // mat3 is column-major: columns are the images of x, y, z.
    gl.uniformMatrix3fv(this.u.uRot, false, [r.r1[0], r.r2[0], r.r3[0], r.r1[1], r.r2[1], r.r3[1], r.r1[2], r.r2[2], r.r3[2]]);
    gl.uniform3fv(this.u.uCentre, this.centre);
    gl.uniform1f(this.u.uMirror, mirror ? -1 : 1);
    const f = 1 / Math.tan((22 / zoom) * Math.PI / 360), aspect = w / h, near = 0.05, far = 3;
    gl.uniformMatrix4fv(this.u.uProj, false, [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1,
                                              0, 0, 2 * far * near / (near - far), 0]);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }
}
