import test from 'node:test';
import assert from 'node:assert/strict';
import {GAMES} from '../web/js/games/index.js';
import * as frog from '../web/js/games/frog/rules.js';
import * as melt from '../web/js/games/meltdown/rules.js';
import {readFileSync} from 'node:fs';

const DT = 1 / 60;
function seeded(seed) { let a = seed; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const OUT = (lane) => ({out: true, lane}), IN = {out: false, lane: 1};
function run(rules, seconds, input) {
  const events = [];
  for (let t = 0; t < seconds && !rules.state.over; t += DT) events.push(...rules.update(DT, typeof input === 'function' ? input(rules.state, t) : input));
  return events;
}
const still = (game, seed = 1) => { const r = game.createRules(seeded(seed)); r.state.spawnIn = 1e9; return r; };   // nothing appears by itself

test('every game in the list has its rules, view, theme and pictures', () => {
  for (const g of GAMES) {
    const dir = new URL(`../web/js/games/${g.id}/`, import.meta.url);
    for (const f of ['index.js', 'rules.js', 'view.js']) readFileSync(new URL(f, dir));
    const m = JSON.parse(readFileSync(new URL(`../web/art/${g.id}/manifest.json`, import.meta.url)));
    for (const s of Object.values(m.sprites)) readFileSync(new URL(`../web/art/${g.id}/${s.file}`, import.meta.url));
    readFileSync(new URL('../web/' + g.card, import.meta.url));
    for (const k of ['font', 'ink', 'panel', 'panelInk', 'accent', 'accentInk', 'page']) assert.ok(g.theme[k], `${g.id} theme.${k}`);
  }
});

const bug = (lane, kind, t = 1) => ({id: 99, lane, kind, phase: 'sit', t, stay: 5});

test('frog: a flick catches the firefly on that reed, once', () => {
  const r = still(frog); r.state.bugs.push(bug(0, 'firefly'));
  const ev = run(r, 1, OUT(0));
  assert.equal(ev.filter((e) => e.type === 'good').length, 1);
  assert.equal(ev.filter((e) => e.type === 'snap').length, 1, 'holding the tongue out does not snap again');
  assert.equal(r.state.score, 1);
});

test('frog: pulling back and flicking again snaps again; moving to another reed does too', () => {
  const r = still(frog);
  let ev = [...run(r, 0.5, OUT(0)), ...run(r, 0.1, IN), ...run(r, 0.5, OUT(0))];
  assert.equal(ev.filter((e) => e.type === 'snap').length, 2);
  ev = run(r, 0.6, OUT(2));
  assert.deepEqual(ev.filter((e) => e.type === 'snap').map((e) => e.lane), [2]);
});

test('frog: passing through the middle on the way to the side does not touch the middle wasp', () => {
  const r = still(frog); r.state.bugs.push(bug(1, 'wasp'), bug(0, 'firefly'));
  run(r, 0.05, OUT(1)); run(r, 0.6, OUT(0));
  assert.equal(r.state.hearts, 3); assert.equal(r.state.score, 1);
});

test('frog: one frame of a key or finger is enough for a snap; one frame of tongue is not', () => {
  for (const [sure, score] of [[true, 1], [false, 0]]) {
    const r = still(frog); r.state.bugs.push(bug(0, 'firefly'));
    run(r, DT / 2, {out: true, lane: 0, sure}); run(r, 0.5, IN);
    assert.equal(r.state.score, score);
  }
});

test('frog: a wasp costs a heart, but not when it has only just landed', () => {
  const r = still(frog); r.state.bugs.push(bug(2, 'wasp')); run(r, 0.5, OUT(2));
  assert.equal(r.state.hearts, 2);
  const f = still(frog); f.state.bugs.push(bug(2, 'wasp', 0)); run(f, 0.2, OUT(2));
  assert.equal(f.state.hearts, 3);
});

test('meltdown: holding licks a drip away; fudge takes longer and is worth more', () => {
  const r = still(melt); r.state.items.push({id: 1, lane: 1, kind: 'drip', y: 0.6, speed: 0.2, left: melt.LICK.drip, touch: 0});
  run(r, 0.3, OUT(1)); assert.equal(r.state.score, 0); assert.ok(r.state.items[0].y < 0.6);
  run(r, 0.5, OUT(1)); assert.equal(r.state.score, 1); assert.equal(r.state.items.length, 0);
  const f = still(melt); f.state.items.push({id: 1, lane: 1, kind: 'fudge', y: 0.6, speed: 0.2, left: melt.LICK.fudge, touch: 0});
  run(f, 0.8, OUT(1)); assert.equal(f.state.score, 0); run(f, 0.6, OUT(1)); assert.equal(f.state.score, 3);
});

test('meltdown: a drip that lands costs a heart; a chilli that lands does not; touching one does', () => {
  const item = (kind) => ({id: 1, lane: 0, kind, y: 0.9, speed: 0.5, left: 0.5, touch: 0});
  let r = still(melt); r.state.items.push(item('drip')); run(r, 0.5, IN); assert.equal(r.state.hearts, 2);
  r = still(melt); r.state.items.push(item('chilli')); run(r, 0.5, IN); assert.equal(r.state.hearts, 3);
  r = still(melt); r.state.items.push({...item('chilli'), y: 0.3, speed: 0.1}); run(r, 0.2, OUT(0)); assert.equal(r.state.hearts, 3, 'time to pull away');
  run(r, 0.3, OUT(0)); assert.equal(r.state.hearts, 2);
});

// Balance: a player who reacts like a person should usually last the round; doing nothing should not score.
const human = (delay, plan) => { let want = IN, at = 0, current = IN; return (s, t) => { const next = plan(s); if (next.lane !== want.lane || next.out !== want.out) { want = next; at = t + delay; } if (t >= at) current = want; return current; }; };
const frogPlan = (s) => { const b = s.bugs.find((x) => x.kind !== 'wasp' && x.phase === 'sit'); return b && s.firedLane === null ? OUT(b.lane) : IN; };
const meltPlan = (s) => { const it = s.items.filter((x) => x.kind !== 'chilli').sort((a, b) => b.y - a.y)[0]; return it ? OUT(it.lane) : IN; };
const rounds = (game, plan, delay) => Array.from({length: 60}, (_, i) => { const r = game.createRules(seeded(i + 1)); run(r, 60, plan ? human(delay, plan) : IN); return r.state; });

for (const [name, game, plan] of [['frog', frog, frogPlan], ['meltdown', melt, meltPlan]]) {
  test(`${name}: fair for quick and slow players`, (t) => {
    const share = (l) => l.filter((s) => s.over === 'time').length / l.length, mean = (l) => l.reduce((a, s) => a + s.score, 0) / l.length;
    const quick = rounds(game, plan, 0.3), slow = rounds(game, plan, 0.65), idle = rounds(game, null);
    t.diagnostic(`quick: ${mean(quick).toFixed(0)} points, ${(100 * share(quick)).toFixed(0)} % last; slow: ${mean(slow).toFixed(0)}, ${(100 * share(slow)).toFixed(0)} %; idle ${mean(idle)}, ${share(idle)}`);
    assert.ok(share(quick) > 0.8); assert.ok(share(slow) > 0.3); assert.ok(mean(quick) > mean(slow));
    assert.equal(mean(idle), 0); if (name === 'meltdown') assert.equal(share(idle), 0);
  });
}
