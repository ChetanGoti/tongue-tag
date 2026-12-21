// Draws Frog Pond. All positions come from layout(), which adapts to wide and tall screens.
import {cover, sprite, tongue, bezier, clamp01, easeOut, Particles} from '../../draw.js';
import {SHOT, RETURN, ARRIVE, LEAVE} from './rules.js';

const TONGUE = {line: '#5d1c2c', lineWidth: 0, fill: '#f0839a', shade: '#cf5277', light: 'rgba(255, 226, 222, 0.85)'};
const FONT = '"Chelsea Market", system-ui';

export class View {
  constructor(art) {
    this.art = art; this.t = 0;
    this.particles = new Particles();
    this.facing = 0;            // lane the frog looks at
    this.shake = 0; this.hurtT = 0; this.gulp = 0;
    this.rings = [];
  }

  layout(w, h) {
    const tall = h > w;
    const dx = Math.min(w * 0.31, h * 0.6);
    const reed = Math.min(h * 0.62, w * (tall ? 0.95 : 0.6));
    const padW = Math.min(h * 0.58, w * 0.82);
    const cx = w / 2;
    const reeds = [
      {x: cx - dx, y: h * (tall ? 0.63 : 0.76), height: reed},
      {x: cx, y: h * (tall ? 0.53 : 0.6), height: reed * 0.8},
      {x: cx + dx, y: h * (tall ? 0.63 : 0.76), height: reed, flip: true},
    ];
    return {cx, reeds, padW, padY: h * (tall ? 0.83 : 0.865), bug: reed * 0.27};
  }

  perch(r) {   // the spot on the stem where bugs sit
    const a = this.art.reed, s = r.height / a.h;
    return [r.x + (a.perch[0] - a.base[0]) * a.w * s * (r.flip ? -1 : 1), r.y + (a.perch[1] - a.base[1]) * a.h * s];
  }

  event(e) {
    const l = this.last;
    if (!l) return;
    const [x, y] = this.perch(l.reeds[e.lane ?? 1]), u = l.bug;
    if (e.type === 'snap') this.facing = e.lane;
    if (e.type === 'good' || e.type === 'gold') {
      this.particles.burst(x, y, e.type === 'gold' ? 26 : 14, {colours: ['#ffe27a', '#fff6c8', '#ffc83d'], speed: u * 2.6, size: u * 0.035, gravity: u * 2});
      this.particles.text(x, y - u * 0.7, `+${e.won}`, u * 0.42, '#fff0b8');
      this.gulp = 1;
    }
    if (e.type === 'hurt') { this.shake = 1; this.hurtT = 0.9; }
    if (e.type === 'miss') this.rings.push({x: l.reeds[e.lane].x, y: l.reeds[e.lane].y, t: 0, r: u});
  }

  draw(g, {w, h, dpr}, s, dt) {
    this.t += dt;
    const l = this.last = this.layout(w, h), {art, t} = this;
    g.save();
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 2.8);
      g.translate(Math.sin(t * 70) * this.shake * 10 * dpr, Math.cos(t * 57) * this.shake * 6 * dpr);
    }
    cover(g, art.pond.img, w, h, 0.5, 0.6);
    this.motes(g, w, h, dpr);

    for (const i of [1, 0, 2]) {
      const r = l.reeds[i], a = art.reed, k = r.height / a.h;
      const bug = s.bugs.find((b) => b.lane === i);
      const sway = Math.sin(t * 0.9 + i * 2.1) * 0.012 + (s.snap?.lane === i && s.snap.hit ? Math.sin(t * 45) * 0.02 : 0);
      this.ripple(g, r.x, r.y, r.height * 0.24, i, dpr);
      if (bug && bug.kind !== 'wasp') this.glow(g, ...this.bugAt(l, bug), l.bug * (bug.kind === 'dragonfly' ? 1.7 : 1.35), this.bugAlpha(bug));
      sprite(g, a, r.x, r.y, k, {ax: a.base[0], ay: a.base[1], flip: !!r.flip, rot: sway});
    }
    for (const b of s.bugs) this.bug(g, l, b);
    this.rings = this.rings.filter((q) => (q.t += dt) < 0.6);
    for (const q of this.rings) this.ring(g, q.x, q.y, q.r * (0.4 + q.t * 1.8), 0.7 * (1 - q.t / 0.6), dpr);
    this.frog(g, l, s, dt, dpr);
    this.particles.draw(g, dt, FONT);
    g.restore();
    if (this.hurtT > 0) {
      this.hurtT -= dt;
      g.fillStyle = `rgba(190, 40, 30, ${0.3 * clamp01(this.hurtT / 0.9)})`; g.fillRect(0, 0, w, h);
    }
  }

  frog(g, l, s, dt, dpr) {
    const {art, t} = this;
    const bob = Math.sin(t * 1.3) * l.padW * 0.004;
    const k = l.padW / art.pad.w, padX = l.cx, padY = l.padY + bob;
    this.ring(g, padX, padY + l.padW * 0.04, l.padW * (0.56 + 0.015 * Math.sin(t)), 0.16, dpr);
    sprite(g, art.pad, padX, padY, k);
    // pick the best picture there is for this moment
    const lane = s.snap ? s.snap.lane : this.facing;
    const wanted = this.hurtT > 0 ? 'frog-hurt' : !s.snap ? 'frog-idle' : lane === 1 ? 'frog-up' : 'frog-side';
    const own = art.has(wanted);
    const a = own ? art[wanted] : art.frog;
    const side = !own || wanted === 'frog-side';
    const flip = side && lane === 2;
    const rot = !own && lane === 1 && s.snap ? 0.3 : 0;
    this.gulp = Math.max(0, this.gulp - dt * 4);
    const breathe = 1 + Math.sin(t * 2.2) * 0.008, squash = 1 + this.gulp * 0.07;
    const fk = l.padW * (a.size || 0.487) / a.w;
    const fx = padX + (flip ? 1 : -1) * l.padW * (own && !side ? 0 : a.shift || 0.012), fy = padY + l.padW * 0.075;
    if (s.snap && lane === 1 && own) this.lick(g, l, s, this.mouthOf(a, fx, fy, fk, flip, rot), dpr);
    if (this.hurtT > 0) g.translate(Math.sin(t * 60) * 3 * dpr * this.hurtT, 0);
    const foot = a.foot || [0.5, 0.98];
    sprite(g, a, fx, fy, fk, {ax: foot[0], ay: foot[1], flip, rot, sx: squash, sy: breathe / squash});
    if (s.snap && !(lane === 1 && own)) this.lick(g, l, s, this.mouthOf(a, fx, fy, fk, flip, rot), dpr);
  }

  mouthOf(a, fx, fy, k, flip, rot) {
    const foot = a.foot || [0.5, 0.98];
    const x = (a.mouth[0] - foot[0]) * a.w * k * (flip ? -1 : 1), y = (a.mouth[1] - foot[1]) * a.h * k;
    return [fx + x * Math.cos(rot) - y * Math.sin(rot), fy + x * Math.sin(rot) + y * Math.cos(rot)];
  }

  lick(g, l, s, m, dpr) {
    const k = s.snap, to = this.perch(l.reeds[k.lane]);
    const out = k.t < SHOT ? easeOut(k.t / SHOT) : 1 - easeOut((k.t - SHOT) / RETURN);
    const tip = [m[0] + (to[0] - m[0]) * out, m[1] + (to[1] - m[1]) * out];
    const bend = k.t < SHOT ? 0 : Math.sin(clamp01((k.t - SHOT) / RETURN) * Math.PI) * l.bug * 0.5;
    const mid = [(m[0] + tip[0]) / 2, (m[1] + tip[1]) / 2 + bend];
    if (Math.hypot(tip[0] - m[0], tip[1] - m[1]) < 6) return;
    const thick = l.padW * 0.021;
    if (k.caught) this.bugSprite(g, k.caught, tip[0], tip[1] - l.bug * 0.12, l.bug * (0.5 + 0.5 * out), 1, k.lane === 2);
    tongue(g, bezier(m, mid, tip), (q) => thick * (0.8 + 1.1 * Math.max(0, q - 0.78) / 0.22), {...TONGUE, lineWidth: 2 * dpr});
  }

  bugAlpha(b) { return b.phase === 'arrive' ? clamp01(b.t / ARRIVE * 2) : b.phase === 'leave' ? 1 - clamp01(b.t / LEAVE) : 1; }

  bugAt(l, b) {
    const [px, py] = this.perch(l.reeds[b.lane]);
    const side = b.lane === 0 ? -1 : b.lane === 2 ? 1 : (b.id % 2 ? 1 : -1), u = l.bug;
    let away = b.phase === 'arrive' ? 1 - easeOut(b.t / ARRIVE) : b.phase === 'leave' ? clamp01(b.t / LEAVE) ** 2 : 0;
    const hover = Math.sin(this.t * 5 + b.id) * u * 0.03;
    return [px + side * away * u * 1.6 + u * 0.06 * -side, py - away * u * 1.5 + hover + Math.sin(away * 9) * u * 0.12];
  }

  bug(g, l, b) {
    const [x, y] = this.bugAt(l, b);
    // a bug about to leave trembles: time to hurry
    const nervous = b.phase === 'sit' && b.stay - b.t < 0.5 && b.kind !== 'wasp' ? Math.sin(this.t * 50) * l.bug * 0.02 : 0;
    this.bugSprite(g, b.kind, x + nervous, y, l.bug * (b.kind === 'wasp' ? 1.45 : 1), this.bugAlpha(b), b.lane === 0 && b.kind === 'wasp');
  }

  bugSprite(g, kind, x, y, size, alpha, flip) {
    const {art} = this;
    if (kind === 'dragonfly' && !art.has('dragonfly')) {     // until it has its own picture: a big golden firefly
      g.save(); g.filter = 'hue-rotate(-18deg) saturate(1.8)';
      sprite(g, art.firefly, x, y, size * 1.35 / art.firefly.h, {alpha, flip}); g.restore();
      return;
    }
    const a = art[kind], big = kind === 'dragonfly' ? 1.4 : 1;
    sprite(g, a, x, y, size * big / a.h, {alpha, flip, sy: 1 + Math.sin(this.t * 18) * 0.015});
  }

  glow(g, x, y, r, alpha) {
    const p = 0.75 + 0.25 * Math.sin(this.t * 4 + x);
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(255, 224, 96, ${0.75 * p * alpha})`);
    grad.addColorStop(0.45, `rgba(255, 205, 64, ${0.28 * p * alpha})`);
    grad.addColorStop(1, 'rgba(255, 200, 60, 0)');
    g.fillStyle = grad; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }

  ring(g, x, y, r, alpha, dpr) {
    g.strokeStyle = `rgba(190, 225, 235, ${alpha})`; g.lineWidth = 2 * dpr;
    g.beginPath(); g.ellipse(x, y, r, r * 0.24, 0, 0, 7); g.stroke();
  }

  ripple(g, x, y, r, i, dpr) {
    for (let k = 0; k < 2; k++) {
      const q = (this.t * 0.22 + k / 2 + i * 0.3) % 1;
      this.ring(g, x, y - r * 0.04, r * (0.3 + q), 0.35 * (1 - q), dpr);
    }
  }

  motes(g, w, h, dpr) {      // far-off fireflies
    for (let i = 0; i < 14; i++) {
      const a = i * 2.399, x = ((i * 0.137 + 0.02 * Math.sin(this.t * 0.25 + a)) % 1) * w;
      const y = h * (0.34 + 0.3 * ((i * 0.31) % 1) + 0.02 * Math.sin(this.t * 0.4 + a * 3));
      const on = clamp01(Math.sin(this.t * 0.9 + a * 5));
      g.fillStyle = `rgba(255, 216, 90, ${0.8 * on})`;
      g.beginPath(); g.arc(x, y, 2 * dpr, 0, 7); g.fill();
      g.fillStyle = `rgba(255, 216, 90, ${0.12 * on})`;
      g.beginPath(); g.arc(x, y, 9 * dpr, 0, 7); g.fill();
    }
  }
}
