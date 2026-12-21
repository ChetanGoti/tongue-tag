// Canvas helpers shared by the games and the picker.

export function fitCanvas(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return {w, h, dpr};
}

export function cover(g, img, w, h, fx = 0.5, fy = 0.5) {
  const s = Math.max(w / img.width, h / img.height);
  g.drawImage(img, (w - img.width * s) * fx, (h - img.height * s) * fy, img.width * s, img.height * s);
}

// Draw a sprite with its anchor (fractions) at x, y. scale is per sprite pixel.
export function sprite(g, s, x, y, scale, {ax = 0.5, ay = 0.5, flip = false, rot = 0, sx = 1, sy = 1, alpha = 1} = {}) {
  g.save();
  g.translate(x, y);
  if (rot) g.rotate(rot);
  g.scale((flip ? -1 : 1) * scale * sx, scale * sy);
  g.globalAlpha *= alpha;
  g.drawImage(s.img, -s.w * ax, -s.h * ay);
  g.restore();
}

export const clamp01 = (v) => Math.max(0, Math.min(1, v));
export const easeOut = (t) => 1 - (1 - clamp01(t)) ** 3;

export function bezier(a, c, b, n = 22) {
  return Array.from({length: n + 1}, (_, i) => {
    const t = i / n, u = 1 - t;
    return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
  });
}

// A tapered band along points with a round end: the tongue. width(t) is the half-width at t (0 root, 1 tip).
export function bandPath(g, pts, width, grow = 0) {
  const n = pts.length - 1, L = [], R = [];
  let nx = 0, ny = 0;
  for (let i = 0; i <= n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
    nx = -dy / d; ny = dx / d;
    const r = width(i / n) + grow;
    L.push([pts[i][0] + nx * r, pts[i][1] + ny * r]);
    R.push([pts[i][0] - nx * r, pts[i][1] - ny * r]);
  }
  const tip = pts[n], r = width(1) + grow, a0 = Math.atan2(ny, nx);
  g.beginPath();
  L.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.arc(tip[0], tip[1], r, a0, a0 - Math.PI, true);
  for (let i = n; i >= 0; i--) g.lineTo(R[i][0], R[i][1]);
  g.closePath();
}

// style: {line, lineWidth, fill, shade, light, groove}. shade falls on the lower-right side.
export function tongue(g, pts, width, style) {
  if (pts.length < 2) return;
  g.save();
  g.lineJoin = g.lineCap = 'round';
  if (style.line) { bandPath(g, pts, width, style.lineWidth); g.fillStyle = style.line; g.fill(); }
  bandPath(g, pts, width);
  g.fillStyle = style.fill; g.fill();
  g.clip();
  const r = width(0.5);
  const shifted = (dx, dy) => pts.map(([x, y]) => [x + dx * r, y + dy * r]);
  g.fillStyle = style.shade;
  bandPath(g, shifted(0.55, 0.75), (t) => width(t) * 0.75); g.fill();
  g.fillStyle = style.fill;
  bandPath(g, shifted(-0.12, -0.12), (t) => width(t) * 0.8); g.fill();
  const stroke = (p, colour, w, from, to) => {
    const a = Math.floor(p.length * from), b = Math.ceil(p.length * to);
    if (b - a < 2) return;
    g.strokeStyle = colour; g.lineWidth = w; g.beginPath();
    for (let i = a; i < b; i++) (i === a ? g.moveTo(...p[i]) : g.lineTo(...p[i]));
    g.stroke();
  };
  if (style.groove) stroke(pts, style.groove, r * 0.16, 0, 0.9);
  stroke(shifted(-0.45, -0.45), style.light, r * 0.22, 0.45, 0.93);
  g.restore();
}

export class Particles {
  constructor() { this.list = []; }
  burst(x, y, n, {colours, speed = 300, size = 5, gravity = 700, life = 0.7, up = 0.4}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.35 + Math.random() * 0.65);
      this.list.push({x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * up, size: size * (0.5 + Math.random()),
                      gravity, life, t: 0, colour: colours[i % colours.length]});
    }
  }
  text(x, y, text, size, colour) { this.list.push({x, y, vx: 0, vy: -size * 2.2, size, gravity: 0, life: 0.8, t: 0, colour, text}); }
  draw(g, dt, font, weight = 400) {
    this.list = this.list.filter((p) => (p.t += dt) < p.life);
    for (const p of this.list) {
      p.vy += p.gravity * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      g.globalAlpha = Math.min(1, 2.5 * (1 - p.t / p.life));
      g.fillStyle = p.colour;
      if (p.text) {
        g.font = `${weight} ${p.size}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(p.text, p.x, p.y);
      } else { g.beginPath(); g.arc(p.x, p.y, p.size, 0, 7); g.fill(); }
    }
    g.globalAlpha = 1;
  }
}
