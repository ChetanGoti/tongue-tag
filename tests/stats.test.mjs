import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer, openDatabase} from '../server/server.mjs';
import {collect, report, SCHEMA} from '../server/collector.mjs';

const id = (n) => String(n).padStart(32, '0');
const DAY = 86400e3, NOW = Date.UTC(2026, 11, 21, 12);
const send = (db, visitor, now, names, env = {}, session = visitor * 1000 + Math.floor(now / DAY)) => collect(db, {v: 1, visitor: id(visitor), session: id(session), sent: 5, env: {device: 'phone', ...env},
  events: names.map((n) => (Array.isArray(n) ? {n: n[0], t: 5, p: n[1]} : {n, t: 5, p: {}}))}, {now});
const end = (game, score, more = {}) => ['end', {game, method: 'camera', score, reason: 'time', seconds: 45, fps: 27, ...more}];

test('only known events and fields are stored', async () => {
  const db = openDatabase(':memory:');
  const r = await send(db, 1, NOW, [['pick', {game: 'frog', email: 'x@y.z'}], ['spy', {a: 1}], ['constructor', {}], ['pick', {game: 'Robert"); DROP'}]]);
  assert.equal(r.stored, 2);
  assert.deepEqual((await db.all('SELECT props FROM events')).map((x) => x.props), ['{"game":"frog"}', '{}']);
  assert.equal((await collect(db, {v: 1, visitor: 'me', session: id(1), events: []})).status, 400);
});

test('the report counts visitors, new and returning, funnel, games and return visits', async () => {
  const db = openDatabase(':memory:');
  await send(db, 1, NOW - 2 * DAY, ['open', ['pick', {game: 'frog'}], ['input', {method: 'camera'}], ['camera', {ok: true}], ['warmup', {ok: true, in: 90, straight: 80, left: 70, right: 60}], ['start', {game: 'frog', method: 'camera', round: 1}], end('frog', 10), end('frog', 20)]);
  await send(db, 1, NOW - DAY, ['open', ['pick', {game: 'meltdown'}], end('meltdown', 8, {reason: 'hearts'})]);
  await send(db, 2, NOW - DAY, ['open', ['camera', {ok: false, reason: 'NotAllowedError'}]], {device: 'desktop'});
  await send(db, 3, NOW, ['open', ['error', {where: 'face', message: 'boom'}]]);
  const r = await report(db, {days: 7, now: NOW});
  assert.deepEqual([r.total.visitors, r.total.fresh, r.total.visits, r.total.rounds, r.total.players], [3, 3, 4, 3, 1]);
  assert.deepEqual(r.daily.slice(-3).map((d) => [d.fresh, d.returning]), [[1, 0], [1, 1], [1, 0]]);
  assert.deepEqual(r.daily.at(-3).rounds, {frog: 2});
  assert.deepEqual(r.funnel.map((x) => x[1]), [3, 1, 1, 1, 1]);
  assert.deepEqual(r.camera.map((x) => x[1]), [1, 1, 1, 1]);
  assert.deepEqual(r.day1, {base: 2, back: 1});
  assert.equal(r.perGame.find((g) => g.id === 'frog').score, 15);
  assert.deepEqual(r.breakdown.device.map((x) => [x.name, x.n]), [['phone', 2], ['desktop', 1]]);
  assert.deepEqual(r.quality.refused, {NotAllowedError: 1});
  assert.deepEqual([r.quality.fps, r.quality.warmup.left, r.quality.warmup.right], [27, 70, 60]);
  assert.equal(r.live, 1); assert.equal(r.errors[0].message, 'boom');
  const f = await report(db, {days: 7, now: NOW, game: 'meltdown'});
  assert.deepEqual([f.total.visitors, f.total.rounds], [1, 1]);
  assert.equal((await report(db, {days: 1, now: NOW})).previous.visitors, 2);
  assert.deepEqual([r.ever, r.shared], [3, 0]);
});

test('days follow the reader\'s time zone', async () => {
  const db = openDatabase(':memory:');
  await send(db, 1, Date.UTC(2026, 11, 20, 20), ['open']);          // 01:30 on the 21st in India
  assert.equal((await report(db, {days: 2, now: NOW, tz: 330})).daily[1].fresh, 1);
  assert.equal((await report(db, {days: 2, now: NOW, tz: 0})).daily[0].fresh, 1);
});

test('server: page headers, event intake, private dashboard, no way out of web/', async (t) => {
  const start = async (o) => { const s = createServer({db: openDatabase(':memory:'), ...o}); await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); }); return `http://127.0.0.1:${s.address().port}`; };
  const base = await start({});
  const page = await fetch(base + '/');
  assert.equal(page.headers.get('cross-origin-embedder-policy'), 'require-corp'); await page.text();
  const body = JSON.stringify({v: 1, visitor: id(1), session: id(2), sent: 1, env: {}, events: [{n: 'open', t: 1, p: {}}]});
  assert.deepEqual(await (await fetch(base + '/api/events', {method: 'POST', body})).json(), {stored: 1});
  assert.equal((await fetch(base + '/api/events', {method: 'POST', body, headers: {origin: 'https://evil.example'}})).status, 403);
  assert.equal((await fetch(base + '/api/events', {method: 'POST', body: 'x'.repeat(70000)}).catch(() => ({status: 413}))).status, 413);
  assert.equal((await (await fetch(base + '/api/stats?days=7')).json()).total.visitors, 1);
  assert.equal((await fetch(base + '/api/stats', {headers: {'x-forwarded-for': '1.2.3.4'}})).status, 403);
  assert.equal((await fetch(base + '/..%2fserver%2fserver.mjs')).status, 404);
  const locked = await start({key: 's3cret'});
  assert.equal((await fetch(locked + '/stats')).status, 403);
  const r = await fetch(locked + '/stats?key=s3cret', {redirect: 'manual'});
  assert.equal(r.status, 303);
  assert.equal((await fetch(locked + '/api/stats', {headers: {cookie: r.headers.get('set-cookie').split(';')[0]}})).status, 200);
});

test('schema.sql is what collector.mjs expects', () => {
  const flat = (t) => t.replace(/--.*/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(flat(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8')), flat(SCHEMA.map((s) => s + ';').join('\n')));
});
