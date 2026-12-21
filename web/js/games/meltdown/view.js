// Draws Meltdown. The scene is laid out in the units of the concept picture (1512 tall, cone at
// x = 0) and scaled to fit, so wide and tall screens share one drawing.
import {sprite, tongue, bezier, clamp01, Particles} from '../../draw.js';

const TONGUE = {fill: '#ee8494', shade: '#d3617a', light: 'rgba(255, 222, 220, 0.75)', groove: 'rgba(178, 62, 92, 0.4)'};
const STACK = [               // top to bottom: picture, x, top y
  ['scoop-pistachio', -8, 200], ['scoop-raspberry', 14, 372], ['scoop-apricot', -10, 538],
  ['scoop-pistachio', 16, 702], ['scoop-raspberry', -4, 864],
];
const CONE = {top: 1050, bottom: 1345};
const LAND = 1352;            // where drips meet the tablecloth
const TRACKS = [
  [[-128, 385], [-150, 560], [-142, 700], [-152, 860], [-150, 1010], [-146, 1110], [-150, LAND]],
  [[-6, 385], [12, 590], [-8, 760], [10, 930], [0, 1080], [0, LAND + 14]],
  [[128, 385], [152, 560], [146, 700], [156, 860], [150, 1010], [146, 1110], [150, LAND]],
];
const COLOURS = {drip: ['#f7c6bd', '#dd9a93', '#fff3ee'], fudge: ['#6b3a28', '#47231a', '#c99a7f'], chilli: ['#a9d97e', '#7fb457', '#eefadd']};

export class View {
  constructor(art) {
    this.art = art; this.t = 0;
    this.particles = new Particles();
    this.puddles = []; this.shake = 0; this.hurtT = 0;
    this.reach = 0; this.tip = null; this.lane = 1;
    this.melt = 0;
  }

  layout(w, h) {
    const k = Math.min(h / 1512, w / 760);
    return {k, x: w / 2, y: h - 1512 * k};
  }

  lean(y) {      // the whole stack sways, more at the top
    const up = clamp01((CONE.bottom - y) / 1150);
    return Math.sin(this.t * 1.1) * 13 * up * up + Math.sin(this.t * 38) * this.shake * 14 * up;
  }

  along(lane, q) {          // point on a drip's path: q = 0 top, 1 tablecloth
    const p = TRACKS[lane], n = p.length - 1;
    const y = p[0][1] + (p[n][1] - p[0][1]) * clamp01(q);
    let i = 0;
    while (i < n - 1 && p[i + 1][1] < y) i++;
    const f = (y - p[i][1]) / (p[i + 1][1] - p[i][1]);
    const e = f * f * (3 - 2 * f);
    return [p[i][0] + (p[i + 1][0] - p[i][0]) * e + this.lean(y), y];
  }

  event(e) {
    const at = (q) => this.along(e.lane ?? 1, q);
    if (e.type === 'good' || e.type === 'gold') {
      const [x, y] = at(0.05);
      this.particles.burst(x, y, e.type === 'gold' ? 24 : 12, {colours: ['#ffffff', '#ffd98a', '#ff9db3', '#c5e59a'], speed: 420, size: 9, gravity: 900});
      this.particles.text(x + (e.lane - 1) * 110, y - 30, `+${e.won}`, 84, '#4b3328');
    }
    if (e.type === 'splat') {
      const [x] = at(1);
      this.puddles.push({x: x + (Math.random() - 0.5) * 30, y: LAND + 6 + Math.random() * 14, r: 0, size: 62 + Math.random() * 20, colours: COLOURS[e.kind]});
      if (this.puddles.length > 6) this.puddles.shift();
      this.particles.burst(x, LAND, 16, {colours: COLOURS[e.kind], speed: 380, size: 10, gravity: 1400});
      this.shake = 1;
    }
    if (e.type === 'hurt') {
      const [x, y] = at(e.y ?? 0.5);
      this.particles.burst(x, y, 28, {colours: ['#e8402f', '#ff9a3d', '#3f9a35'], speed: 560, size: 10, gravity: 900});
      this.shake = 1; this.hurtT = 0.7;
    }
  }

  draw(g, {w, h}, s, dt, input) {
    this.t += dt; this.shake = Math.max(0, this.shake - dt * 2.4);
    const l = this.layout(w, h), {art} = this;
    g.fillStyle = '#f4eddb'; g.fillRect(0, 0, w, h);
    const sun = g.createRadialGradient(w * 0.24, h * 0.1, 0, w * 0.24, h * 0.1, Math.max(w, h) * 0.8);
    sun.addColorStop(0, 'rgba(255, 252, 236, 0.9)'); sun.addColorStop(1, 'rgba(255, 246, 220, 0)');
    g.fillStyle = sun; g.fillRect(0, 0, w, h);
    g.save();
    g.translate(l.x, l.y); g.scale(l.k, l.k);

    const tb = art.table, tk = (tb.size || 1126) / tb.w;
    sprite(g, tb, 0, 1512, tk, {ax: 0.5, ay: 1});
    // the cone's shadow on the cloth
    g.fillStyle = 'rgba(120, 92, 70, 0.16)';
    g.beginPath(); g.ellipse(120, LAND - 8, 210, 26, -0.06, 0, 7); g.fill();
    for (const p of this.puddles) { p.r += (1 - p.r) * Math.min(1, dt * 9); this.puddle(g, p); }

    // heat: the stack sags a little as the round goes on
    this.melt += ((s.over ? this.melt : 1 - s.time / 45) - this.melt) * Math.min(1, dt * 2);
    const c = art.cone;
    sprite(g, c, this.lean(1200) * 0.4, CONE.bottom, (CONE.bottom - CONE.top) / c.h * 1.02, {ax: 0.5, ay: 1});
    const scoop = (i) => {
      const [name, x, y] = STACK[i], a = art[name], sag = 1 + this.melt * 0.035 * (1 + 0.3 * Math.sin(this.t * 2 + i));
      sprite(g, a, x + this.lean(y + 120), y + 262, 325 / a.w, {ay: 1, sx: sag, sy: 1 / sag, rot: this.lean(y) * 0.0012});
    };
    for (let i = STACK.length - 1; i > 0; i--) scoop(i);
    for (const it of s.items) this.item(g, it);
    scoop(0);                 // drips come out from under the top scoop
    this.mouth(g, s, dt, input);
    this.particles.draw(g, dt, '"Baloo 2", system-ui', 800);
    g.restore();
    if (this.hurtT > 0) {
      this.hurtT -= dt;
      g.fillStyle = `rgba(226, 66, 40, ${0.28 * clamp01(this.hurtT / 0.7)})`; g.fillRect(0, 0, w, h);
    }
  }

  item(g, it) {
    const chilli = it.kind === 'chilli';
    const [base, dark, light] = COLOURS[it.kind];
    const r = chilli ? 13 : it.kind === 'fudge' ? 29 : 23;
    const q = Math.max(0.02, it.y), n = 26;
    const pts = Array.from({length: n + 1}, (_, i) => this.along(it.lane, q * i / n));
    const shape = (grow) => {
      const width = (t) => {
        const neck = 0.5 + 0.12 * Math.sin(t * 17 + it.id * 2 + this.t);        // lumpy, slow
        const bulb = Math.exp(-(((1 - t) * q * 9) ** 2) * 1.6);
        return (r * (neck + (1 - neck) * bulb + (t < 0.08 ? 0.5 * (1 - t / 0.08) : 0))) + grow;
      };
      g.beginPath();
      const L = [], R = [];
      pts.forEach(([x, y], i) => { const v = width(i / n); L.push([x - v, y]); R.push([x + v, y]); });
      L.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      const [ex, ey] = pts[n], v = width(1);
      g.arc(ex, ey, v, Math.PI, 0, true);
      R.reverse().forEach(([x, y]) => g.lineTo(x, y));
      g.closePath();
    };
    g.save(); g.lineJoin = 'round';
    g.save(); g.translate(7, 9); shape(1); g.fillStyle = 'rgba(96, 52, 40, 0.2)'; g.fill(); g.restore();
    const [hx, hy] = pts[n];
    const grad = g.createLinearGradient(hx - r, 0, hx + r, 0);
    grad.addColorStop(0, base); grad.addColorStop(0.55, base); grad.addColorStop(1, dark);
    shape(0); g.fillStyle = grad; g.fill();
    g.strokeStyle = light; g.lineCap = 'round'; g.lineWidth = r * 0.22; g.globalAlpha = 0.85;
    g.beginPath(); g.moveTo(hx - r * 0.42, hy - r * 0.9); g.quadraticCurveTo(hx - r * 0.62, hy - r * 0.1, hx - r * 0.3, hy + r * 0.35); g.stroke();
    g.restore();
    if (chilli) {
      const a = this.art.chilli, warn = it.touch > 0 ? Math.sin(this.t * 60) * 7 : 0;
      sprite(g, a, hx + warn, hy - 20, 205 / a.h, {ay: 0.12, flip: it.lane === 2, rot: Math.sin(this.t * 3 + it.id) * 0.08});
    }
  }

  puddle(g, p) {
    const [base, dark, light] = p.colours, r = p.size * p.r;
    g.fillStyle = 'rgba(96, 60, 40, 0.18)'; g.beginPath(); g.ellipse(p.x + 5, p.y + 8, r * 1.04, r * 0.3, 0, 0, 7); g.fill();
    g.fillStyle = dark; g.beginPath(); g.ellipse(p.x, p.y + 4, r, r * 0.28, 0, 0, 7); g.fill();
    g.fillStyle = base; g.beginPath(); g.ellipse(p.x, p.y, r, r * 0.26, 0, 0, 7); g.fill();
    g.fillStyle = light; g.beginPath(); g.ellipse(p.x - r * 0.35, p.y - r * 0.08, r * 0.24, r * 0.05, 0, 0, 7); g.fill();
  }

  mouth(g, s, dt, input) {
    const out = input.out && s.numb <= 0 && !s.over;
    if (out && this.reach < 0.05) { this.lane = input.lane; this.tip = null; }
    if (out && input.lane !== this.lane) { this.lane = input.lane; }
    this.reach += ((out ? 1 : 0) - this.reach) * Math.min(1, dt * (out ? 16 : 12));
    if (this.reach < 0.02) { this.tip = null; return; }
    const side = this.lane - 1;
    const it = s.items.find((x) => x.lane === this.lane);
    const q = it ? Math.max(0.1, it.y) : 0.42 + 0.05 * Math.sin(this.t * 7);
    const [ax, ay] = this.along(this.lane, q);
    const want = [ax + side * 34, ay + (it ? 34 : 0)];
    const root = [side * 330, 1660];
    this.tip ||= [root[0], root[1]];
    const f = Math.min(1, dt * 20);
    this.tip[0] += (want[0] - this.tip[0]) * f; this.tip[1] += (want[1] - this.tip[1]) * f;
    const tip = [root[0] + (this.tip[0] - root[0]) * this.reach, root[1] + (this.tip[1] - root[1]) * this.reach];
    if (Math.hypot(tip[0] - root[0], tip[1] - root[1]) < 40) return;
    const wob = Math.sin(this.t * 13) * 10;
    const ctrl = [side ? side * 205 + wob : wob, tip[1] + (root[1] - tip[1]) * (side ? 0.32 : 0.5)];
    const pts = bezier(root, ctrl, tip, 30);
    g.save(); g.translate(14, 14); g.globalAlpha = 0.14;
    tongue(g, pts, (t) => 62 - 12 * t, {fill: '#5b3a2c', shade: '#5b3a2c', light: '#5b3a2c'});
    g.restore();
    tongue(g, pts, (t) => 62 - 12 * t, TONGUE);
  }
}
