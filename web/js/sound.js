// Small sound effects made in the browser: no files to load.
export class Sound {
  constructor() {
    this.on = localStorage.getItem('tt-sound') !== 'off';
    this.ctx = null;
  }
  toggle() { this.on = !this.on; localStorage.setItem('tt-sound', this.on ? 'on' : 'off'); if (this.on) this.play('tick'); return this.on; }
  unlock() { this.ctx ||= new AudioContext(); if (this.ctx.state === 'suspended') this.ctx.resume(); }
  note(type, f0, f1, len, vol, wait = 0) {
    const c = this.ctx, t = c.currentTime + wait, o = c.createOscillator(), a = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len);
    a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(vol, t + 0.008); a.gain.exponentialRampToValueAtTime(0.0005, t + len);
    o.connect(a).connect(c.destination); o.start(t); o.stop(t + len + 0.02);
  }
  play(name) {
    if (!this.on || !this.ctx) return;
    const n = this.note.bind(this);
    ({
      snap: () => n('sine', 260, 720, 0.09, 0.12),
      lick: () => n('sine', 240, 420, 0.14, 0.12),
      good: () => { n('triangle', 620, 640, 0.1, 0.16); n('triangle', 930, 960, 0.16, 0.14, 0.06); },
      gold: () => [660, 880, 1100, 1320].forEach((f, i) => n('triangle', f, f, 0.18, 0.14, i * 0.06)),
      miss: () => n('sine', 220, 150, 0.1, 0.07),
      hurt: () => { n('sawtooth', 210, 70, 0.32, 0.13); n('square', 330, 110, 0.18, 0.05); },
      splat: () => { n('sine', 190, 60, 0.28, 0.22); n('triangle', 420, 120, 0.12, 0.08); },
      tick: () => n('sine', 520, 520, 0.09, 0.12),
      go: () => n('sine', 780, 800, 0.25, 0.15),
      over: () => [520, 440, 350].forEach((f, i) => n('triangle', f, f * 0.98, 0.28, 0.14, i * 0.16)),
    })[name]?.();
  }
}
