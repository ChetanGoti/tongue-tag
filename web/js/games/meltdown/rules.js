// Meltdown: drips run down the left, front and right of the cone. Hold the tongue on a side to
// lick its drip away before it lands. Chillies slide down too: keep the tongue off that side.
import {newRound, progress, lerp, scoreGood, loseHeart, finishIfDone, Aim} from '../round.js';

const SETTLE = 0.05;
const BURN_AFTER = 0.24;          // time to pull away from a chilli
const NUMB = 0.7;                 // after a burn the tongue does nothing for a moment
export const LICK = {drip: 0.55, fudge: 1.15};
export const POINTS = {drip: 1, fudge: 3};

export function createRules(rand) {
  const s = {...newRound(rand), items: [], spawnIn: 0.5, aim: new Aim(SETTLE), licking: null, numb: 0, lastLane: null};
  return {state: s, update: (dt, input) => update(s, dt, input)};
}

function spawn(s, p) {
  const free = [0, 1, 2].filter((l) => !s.items.some((it) => it.lane === l));
  if (!free.length) return;
  // prefer a side other than the last one, so the tongue keeps moving
  const pool = free.length > 1 ? free.filter((l) => l !== s.lastLane) : free;
  const lane = pool[Math.floor(s.rand() * pool.length)];
  const r = s.rand();
  const chillies = s.items.some((it) => it.kind === 'chilli');
  const kind = r < lerp(0.14, 0.26, p) && !chillies ? 'chilli' : r > 0.86 ? 'fudge' : 'drip';
  const fall = lerp(4.8, 2.3, p) * (kind === 'chilli' ? 0.75 : 1) * (0.92 + s.rand() * 0.16);
  s.items.push({id: s.nextId++, lane, kind, y: 0, speed: 1 / fall, left: LICK[kind] || 0, touch: 0});
  s.lastLane = lane;
}

function update(s, dt, input) {
  const events = [];
  if (s.over) return events;
  const p = progress(s);
  s.spawnIn -= dt;
  if (s.spawnIn <= 0) { spawn(s, p); s.spawnIn = lerp(1.6, 0.78, p) * (0.85 + s.rand() * 0.3); }

  s.numb = Math.max(0, s.numb - dt);
  const lane = s.numb > 0 ? null : s.aim.update(dt, input);
  s.licking = null;
  for (const it of s.items) {
    const touched = lane === it.lane;
    if (it.kind === 'chilli') {
      it.y += it.speed * dt;
      it.touch = touched && it.y > 0.06 ? it.touch + dt : 0;
      if (it.touch >= BURN_AFTER) {
        it.gone = true; s.numb = NUMB; loseHeart(s);
        events.push({type: 'hurt', lane: it.lane, y: it.y});
      } else if (it.y >= 1) { it.gone = true; events.push({type: 'dodge', lane: it.lane}); }
      continue;
    }
    if (touched) {
      if (!it.licked) { it.licked = true; events.push({type: 'lick', lane: it.lane}); }
      s.licking = it;
      it.y -= it.y * dt / Math.max(it.left, dt);   // the drip shrinks back to its start
      it.left -= dt;
      if (it.left <= 0) {
        it.gone = true;
        const won = scoreGood(s, POINTS[it.kind]);
        events.push({type: it.kind === 'fudge' ? 'gold' : 'good', lane: it.lane, won});
      }
      continue;
    }
    it.y += it.speed * dt;
    if (it.y >= 1) {
      it.gone = true; s.missed++; loseHeart(s);
      events.push({type: 'splat', lane: it.lane, kind: it.kind});
    }
  }
  s.items = s.items.filter((it) => !it.gone);
  finishIfDone(s, dt, events);
  return events;
}
