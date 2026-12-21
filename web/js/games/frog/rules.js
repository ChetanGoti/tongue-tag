// Frog Pond: bugs land on three reeds. A quick flick of the tongue grabs what sits there.
// Holding the tongue out does nothing: it has to come back in before the next snap.
import {newRound, progress, lerp, scoreGood, loseHeart, finishIfDone, Aim} from '../round.js';

export const SHOT = 0.11;        // seconds for the tongue to reach the reed
export const RETURN = 0.2;       // and to come back
export const ARRIVE = 0.45;
export const LEAVE = 0.4;
const SETTLE = 0.06;
const RE_AIM = 0.16;             // a held tongue that clearly moves to another reed snaps again
const WASP_GRACE = 0.25;         // a wasp that has only just landed can't sting yet

export const POINTS = {firefly: 1, dragonfly: 3, wasp: 0};

export function createRules(rand) {
  const s = {...newRound(rand), bugs: [], snap: null, spawnIn: 0.5, aim: new Aim(SETTLE), firedLane: null};
  return {state: s, update: (dt, input) => update(s, dt, input)};
}

function spawn(s, p) {
  const free = [0, 1, 2].filter((l) => !s.bugs.some((b) => b.lane === l));
  if (!free.length) return;
  const lane = free[Math.floor(s.rand() * free.length)];
  const wasps = s.bugs.filter((b) => b.kind === 'wasp').length;
  const r = s.rand();
  const kind = r < 0.09 ? 'dragonfly' : r < 0.09 + lerp(0.2, 0.36, p) && wasps < 2 ? 'wasp' : 'firefly';
  const stay = lerp(2.7, 1.35, p) * (kind === 'dragonfly' ? 0.75 : 1) * (0.9 + s.rand() * 0.25);
  s.bugs.push({id: s.nextId++, lane, kind, phase: 'arrive', t: 0, stay});
}

const catchable = (b) => b.phase === 'sit' || (b.phase === 'arrive' && b.t > ARRIVE * 0.6) || (b.phase === 'leave' && b.t < LEAVE * 0.35);

function update(s, dt, input) {
  const events = [];
  if (s.over) return events;
  const p = progress(s);

  s.spawnIn -= dt;
  if (s.spawnIn <= 0) { spawn(s, p); s.spawnIn = lerp(1.15, 0.5, p) * (0.8 + s.rand() * 0.4); }

  for (const b of s.bugs) {
    b.t += dt;
    if (b.phase === 'arrive' && b.t >= ARRIVE) { b.phase = 'sit'; b.t = 0; }
    else if (b.phase === 'sit' && b.t >= b.stay) { b.phase = 'leave'; b.t = 0; }
    else if (b.phase === 'leave' && b.t >= LEAVE) {
      b.gone = true;
      if (b.kind !== 'wasp') { s.missed++; s.combo = 0; events.push({type: 'away', lane: b.lane}); }
    }
  }

  const lane = s.aim.update(dt, input);
  if (!input.out) s.firedLane = null;
  const fresh = lane !== null && (s.firedLane === null || (lane !== s.firedLane && s.aim.held >= RE_AIM));
  if (fresh && !s.snap) {
    s.snap = {lane, t: 0, hit: false, caught: null};
    s.firedLane = lane;
    events.push({type: 'snap', lane});
  }

  if (s.snap) {
    const k = s.snap;
    k.t += dt;
    if (!k.hit && k.t >= SHOT) {
      k.hit = true;
      const b = s.bugs.find((x) => x.lane === k.lane && !x.gone && catchable(x));
      if (!b) { s.combo = 0; events.push({type: 'miss', lane: k.lane}); }
      else if (b.kind === 'wasp') {
        if (b.phase === 'arrive' || (b.phase === 'sit' && b.t < WASP_GRACE)) {
          events.push({type: 'miss', lane: k.lane});
        } else {
          loseHeart(s);
          if (b.phase !== 'leave') { b.phase = 'leave'; b.t = 0; }
          events.push({type: 'hurt', lane: k.lane});
        }
      } else {
        b.gone = true; k.caught = b.kind;
        const won = scoreGood(s, POINTS[b.kind]);
        events.push({type: b.kind === 'dragonfly' ? 'gold' : 'good', lane: k.lane, won});
      }
    }
    if (k.t >= SHOT + RETURN) s.snap = null;
  }
  s.bugs = s.bugs.filter((b) => !b.gone);
  finishIfDone(s, dt, events);
  return events;
}
