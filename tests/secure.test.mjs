import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer, openDatabase} from '../server/server.mjs';
import {collect, report, EVENTS_A_DAY} from '../server/collector.mjs';
import {PROTECT, HTTPS_ONLY, PER_MINUTE, addressKey, dashboard} from '../server/secure.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const NOW = Date.UTC(2026, 11, 22, 12), message = (visitor, n) => ({v: 1, visitor: String(visitor).padStart(32, '0'), session: '1'.padStart(32, '0'), sent: 1, env: {}, events: Array.from({length: n}, () => ({n: 'open', t: 1, p: {}}))});

test('files, pages and server send the same protections', () => {
  const first = read('web/_headers').split(/\n(?=\S)/)[0];
  for (const [k, v] of Object.entries({...PROTECT, 'Strict-Transport-Security': HTTPS_ONLY})) assert.ok(first.includes(`\n  ${k}: ${v}`), k);
  assert.doesNotMatch(PROTECT['Content-Security-Policy'], /script-src[^;]*unsafe-inline|'unsafe-eval'/);
});
test('limits in wrangler.jsonc match the code', () => {
  const limits = [...read('wrangler.jsonc').matchAll(/"limit": (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(limits, Object.values(PER_MINUTE));
});
test('one message stores at most 20 events, and a day has a ceiling that resets', async () => {
  const db = openDatabase(':memory:');
  assert.equal((await collect(db, message(1, 50), {now: NOW})).stored, 20);
  await db.batch([['UPDATE budget SET events = ?', [EVENTS_A_DAY]]]);
  assert.deepEqual(await collect(db, message(2, 1), {now: NOW}), {status: 429, stored: 0});
  assert.equal((await report(db, {now: NOW})).full, true);
  assert.equal((await collect(db, message(2, 1), {now: NOW + 86400e3})).stored, 1);
});
test('an IPv6 home counts as one address', () => {
  assert.equal(addressKey('2001:db8:1:2:aaaa::1'), addressKey('2001:db8:1:2:bbbb:c:d:e'));
  assert.notEqual(addressKey('2001:db8:1:2::1'), addressKey('2001:db8:1:3::1'));
  assert.equal(addressKey('2001:db8::1'), '2001:db8:0:0::/64'); assert.equal(addressKey('1.2.3.4'), '1.2.3.4'); assert.equal(addressKey(''), 'unknown');
});
test('flooding is refused per address, without blocking score sharing', async (t) => {
  const s = createServer({db: openDatabase(':memory:')}); await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); });
  const base = `http://127.0.0.1:${s.address().port}`, post = async (p, b) => (await fetch(base + p, {method: 'POST', body: JSON.stringify(b)})).status;
  const got = []; for (let i = 0; i < 25; i++) got.push(await post('/api/events', message(1, 1)));
  assert.deepEqual([got.filter((x) => x === 200).length, got.at(-1)], [20, 429]);
  assert.equal(await post('/api/round', {game: 'frog'}), 200);
  const r = await fetch(base + '/stats'), html = await r.text(), nonce = /nonce="([0-9a-f]{32})"/.exec(html)[1];
  assert.ok(r.headers.get('content-security-policy').includes(`'nonce-${nonce}'`)); assert.notEqual(dashboard(html).policy, r.headers.get('content-security-policy'));
});
