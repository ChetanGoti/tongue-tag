import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer, openDatabase} from '../server/server.mjs';
import {startRound, saveResult, findResult, resultPage} from '../server/results.mjs';

const NOW = Date.UTC(2026, 11, 23, 12), S = 'secret';
const round = {score: 42, good: 20, combo: 9, seconds: 45, mode: 'tongue'};
const ticket = async (game = 'frog', at = NOW) => (await startRound(S, {game}, at)).body.ticket;
const why = async (body, at = NOW + 49e3, db = openDatabase(':memory:')) => (await saveResult(db, S, body, at)).body.why;

test('a real round gets a page with its score and its way of playing', async () => {
  const db = openDatabase(':memory:'), r = await saveResult(db, S, {...round, ticket: await ticket()}, NOW + 49e3);
  assert.equal(r.status, 200);
  const found = await findResult(db, r.body.id), html = resultPage(found, 'https://x.example');
  assert.deepEqual([found.score, found.mode, found.game], [42, 'tongue', 'frog']);
  assert.match(html, /42 points in Frog Pond, played by tongue only/);
  assert.match(html, /og:image" content="https:\/\/x\.example\/art\/share\.jpg/);
});

test('forged, reused, instant, late and impossible results get no seal', async () => {
  const t = await ticket();
  assert.equal(await why({...round}), 'ticket');
  assert.equal(await why({...round, ticket: t.replace('.frog.', '.meltdown.')}), 'ticket');
  assert.equal(await why({...round, ticket: t.replace(String(NOW), String(NOW - 60e3))}), 'ticket');
  assert.equal(await why({...round, ticket: (await startRound('other', {game: 'frog'}, NOW)).body.ticket}), 'ticket');
  assert.equal(await why({...round, ticket: t}, NOW + 5e3), 'time');
  assert.equal(await why({...round, ticket: t}, NOW + 3 * 3600e3), 'late');
  for (const bad of [{score: 9999}, {score: 1}, {combo: 21}, {good: 500}, {score: 4.2}, {score: '42'}]) assert.equal(await why({...round, ...bad, ticket: t}), 'score', JSON.stringify(bad));
  assert.equal(await why({...round, mode: 'constructor', ticket: t}), 'fields');
  const db = openDatabase(':memory:');
  const a = await saveResult(db, S, {...round, mode: 'keys', ticket: t}, NOW + 49e3), b = await saveResult(db, S, {...round, score: 60, ticket: t}, NOW + 50e3);
  assert.equal(a.body.id, b.body.id);
  assert.deepEqual([(await findResult(db, a.body.id)).score, (await findResult(db, a.body.id)).mode], [42, 'keys'], 'the first answer stays');
});

test('unknown links and odd hosts are harmless', async () => {
  const db = openDatabase(':memory:');
  for (const id of ['', 'zzzzzzzzzz', "x' OR 1=1", '../stats']) assert.equal(await findResult(db, id), null);
  assert.doesNotMatch(resultPage(null, 'https://"><script>'), /"><script>/);
  assert.equal((await startRound(S, {game: 'chess'})).status, 400);
});

test('over HTTP: ticket, too-fast result, missing page', async (t) => {
  const s = createServer({db: openDatabase(':memory:')}); await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); });
  const base = `http://127.0.0.1:${s.address().port}`, post = (p, b) => fetch(base + p, {method: 'POST', body: JSON.stringify(b)});
  const {ticket: tk} = await (await post('/api/round', {game: 'meltdown'})).json();
  assert.equal((await post('/api/result', {...round, ticket: tk})).status, 422);
  const ok = await post('/api/result', {score: 0, good: 0, combo: 0, seconds: 1, mode: 'finger', ticket: tk});
  const {id} = await ok.json(), page = await fetch(`${base}/r/${id}`);
  assert.equal(page.status, 200); assert.match(await page.text(), /0 points in Meltdown, played with a finger/);
  assert.equal((await fetch(base + '/r/zzzzzzzzzz')).status, 404);
});
