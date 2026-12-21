// What every game's rules share: a timed round with hearts, a score and a combo.
// Rules never touch the page, so they can be tested with `node --test`.

export const ROUND_SECONDS = 45;
export const HEARTS = 3;

export function newRound(rand = Math.random) {
  return {rand, time: ROUND_SECONDS, hearts: HEARTS, score: 0, combo: 0, bestCombo: 0,
          good: 0, missed: 0, hurt: 0, over: null, nextId: 1};
}

// 0 at the start of the round, 1 at the end: every difficulty curve reads this.
export const progress = (s) => 1 - s.time / ROUND_SECONDS;
export const lerp = (a, b, t) => a + (b - a) * t;

export const multiplier = (combo) => 1 + Math.min(4, Math.floor(combo / 5));

export function scoreGood(s, points) {
  s.combo++; s.good++;
  s.bestCombo = Math.max(s.bestCombo, s.combo);
  const won = points * multiplier(s.combo);
  s.score += won;
  return won;
}

export function loseHeart(s) { s.hearts--; s.combo = 0; s.hurt++; }

// Call last in update(): ends the round once.
export function finishIfDone(s, dt, events) {
  s.time = Math.max(0, s.time - dt);
  if (s.hearts <= 0) s.over = 'hearts';
  else if (s.time <= 0) s.over = 'time';
  if (s.over) events.push({type: 'over', reason: s.over});
}

// Tongue classification passes through "straight" on its way to a side, so a move only counts
// once the lane has been steady for a moment. Keys and fingers (input.sure) count at once. Returns the steady lane, or null.
export class Aim {
  constructor(settle) { this.settle = settle; this.lane = null; this.held = 0; }
  update(dt, input) {
    const lane = input.out ? input.lane : null;
    if (lane !== this.lane) { this.lane = lane; this.held = input.sure ? 1 : 0; } else this.held += dt;
    return this.lane !== null && this.held >= this.settle ? this.lane : null;
  }
}
