// The statistics collector: checks and stores events, and answers the dashboard's questions.
// Plain request in, plain object out, and a tiny database interface: all(sql, params) for one
// question, batch([[sql, params], ...]) to write several things at once. The same file runs in
// Node with SQLite (server.mjs) and on Cloudflare with D1 (worker.mjs).
// It stores no IP address and no full user agent.
//
// D1's free plan counts every row written (also in an index) and every row a question looks at,
// so there is one index only, and each question reads just the events with one name.

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, visitor TEXT NOT NULL, session TEXT NOT NULL,
    name TEXT NOT NULL, game TEXT, method TEXT, props TEXT NOT NULL,
    device TEXT, os TEXT, browser TEXT, country TEXT, lang TEXT, ref TEXT, source TEXT, campaign TEXT)`,
  'CREATE INDEX IF NOT EXISTS events_name ON events (name, ts)',
  'CREATE TABLE IF NOT EXISTS visitors (id TEXT PRIMARY KEY, first INTEGER NOT NULL, last INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS results (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, game TEXT NOT NULL, mode TEXT NOT NULL, score INTEGER NOT NULL, good INTEGER NOT NULL, combo INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS budget (day INTEGER PRIMARY KEY, events INTEGER NOT NULL)',
];

const num = (max) => (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : undefined);
const text = (max) => (v) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const flag = (v) => (typeof v === 'boolean' ? v : undefined);
const game = (v) => (typeof v === 'string' && /^[a-z0-9-]{1,24}$/.test(v) ? v : undefined);
const oneOf = (...list) => (v) => (list.includes(v) ? v : undefined);
const method = oneOf('camera', 'keys', 'touch');
const percent = num(100);

// Every event the page may send, with every field. Anything else is dropped.
export const EVENTS = {
  open: {},
  pick: {game},
  input: {method},
  model: {ms: num(600000), threads: num(64)},
  camera: {ok: flag, reason: text(40)},
  warmup: {ok: flag, saved: flag, method: oneOf('patch', 'features'), in: percent, straight: percent, left: percent, right: percent},
  start: {game, method, round: num(10000)},
  end: {game, method, score: num(100000), reason: oneOf('time', 'hearts'), seconds: num(600), combo: num(10000), good: num(10000), missed: num(10000), hurt: num(10), fps: num(240)},
  share: {game, method, how: oneOf('device', 'post', 'copy', 'save')},
  leave: {seconds: num(86400)},
  error: {where: text(24), message: text(120)},
};

const ID = /^[0-9a-f-]{32,36}$/i;
const MAX_AGE = 24 * 3600e3;

// D1's free plan writes 100,000 rows a day and an event takes 2. Counting stops here for the day, so a
// flood of fake events can't use up what score sharing needs. Resets at midnight UTC, as D1 does.
export const EVENTS_A_DAY = 30000;
const EVENTS_A_MESSAGE = 20;

// Returns {status, stored}. country comes from the host (for example Cloudflare's cf-ipcountry).
export async function collect(db, body, {now = Date.now(), country = null} = {}) {
  if (!body || body.v !== 1 || !ID.test(body.visitor) || !ID.test(body.session) || !Array.isArray(body.events)) return {status: 400, stored: 0};
  const utcDay = Math.floor(now / 86400e3), used = (await db.all('SELECT events FROM budget WHERE day = ?', [utcDay]))[0]?.events || 0;
  if (used >= EVENTS_A_DAY) return {status: 429, stored: 0};
  const env = body.env && typeof body.env === 'object' ? body.env : {};
  const e = (k, max) => text(max)(env[k]) || null;
  const sent = Number.isFinite(body.sent) ? body.sent : now;
  const writes = []; let first = now;
  for (const ev of body.events.slice(0, EVENTS_A_MESSAGE)) {
    const fields = Object.hasOwn(EVENTS, ev?.n) ? EVENTS[ev.n] : null;
    if (!fields) continue;
    const p = {};
    for (const [k, check] of Object.entries(fields)) { const v = check(ev.p?.[k]); if (v !== undefined) p[k] = v; }
    // the player's clock may be wrong: only trust how long ago the event happened
    const age = Number.isFinite(ev.t) ? Math.max(0, Math.min(MAX_AGE, sent - ev.t)) : 0;
    first = Math.min(first, now - age);
    writes.push([`INSERT INTO events (ts, visitor, session, name, game, method, props, device, os, browser, country, lang, ref, source, campaign)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [now - age, body.visitor, body.session, ev.n, p.game ?? null, ev.n === 'warmup' ? null : p.method ?? null, JSON.stringify(p),
       e('device', 10), e('os', 12), e('browser', 20), country, e('lang', 5), e('ref', 80), e('source', 40), e('campaign', 40)]]);
  }
  const stored = writes.length;
  if (stored) {
    writes.push(['INSERT INTO visitors (id, first, last) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET first = MIN(first, excluded.first), last = MAX(last, excluded.last)',
      [body.visitor, first, now]],
      ['INSERT INTO budget (day, events) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET events = events + excluded.events', [utcDay, stored]]);
    await db.batch(writes);
  }
  return {status: 200, stored};
}

const DAY = 86400e3;

// Everything the dashboard shows, for the last `days` days in the reader's time zone
// (tz = minutes east of UTC), optionally for one game.
export async function report(db, {days = 30, tz = 0, game: only = null, now = Date.now()} = {}) {
  days = Math.max(1, Math.min(365, Math.round(days) || 30));
  tz = Math.max(-840, Math.min(840, Math.round(tz) || 0));
  if (!game(only)) only = null;
  const off = tz * 60e3, today = Math.floor((now + off) / DAY);
  const from = (today - days + 1) * DAY - off, before = from - days * DAY, end = now + 1;
  const day = (col) => `CAST((${col} + ${off}) / ${DAY} AS INTEGER)`;
  // With a game chosen, everything counts only the visitors who picked that game in the period.
  const who = only ? " AND visitor IN (SELECT visitor FROM events WHERE name = 'pick' AND ts >= ? AND game = ?)" : '';
  const W = (start) => (only ? [start, only] : []);
  const mine = only ? ' AND game = ?' : '', G = only ? [only] : [];
  const one = async (sql, p) => (await db.all(sql, p))[0];
  const people = async (name, extra = '') => (await one(`SELECT COUNT(DISTINCT visitor) n FROM events WHERE name = ? AND ts >= ?${extra}${who}`, [name, from, ...W(from)])).n;
  const prop = (k) => `json_extract(props, '$.${k}')`;
  // the middle value of x, per group
  const middle = (rows, p, group = "''") => db.all(`SELECT g, AVG(x) x FROM (SELECT g, x, ROW_NUMBER() OVER (PARTITION BY g ORDER BY x) r, COUNT(*) OVER (PARTITION BY g) n
      FROM (SELECT ${group} g, ${rows}) WHERE x IS NOT NULL) WHERE r IN ((n + 1) / 2, (n + 2) / 2) GROUP BY g`, p);
  const middleOf = async (rows, p) => (await middle(rows, p))[0]?.x ?? null;

  const totals = async (a, b) => ({
    ...await one(`SELECT COUNT(DISTINCT visitor) visitors, COUNT(DISTINCT session) visits, COUNT(DISTINCT CASE WHEN v.first >= ? THEN visitor END) fresh
                  FROM events JOIN visitors v ON v.id = visitor WHERE name = 'open' AND ts >= ? AND ts < ?${who}`, [a, a, b, ...W(a)]),
    ...await one(`SELECT COUNT(*) rounds, COUNT(DISTINCT visitor) players FROM events WHERE name = 'end' AND ts >= ? AND ts < ?${mine}`, [a, b, ...G]),
  });
  const total = await totals(from, end), previous = await totals(before, from);
  const all = await one('SELECT COUNT(*) ever, COALESCE(SUM(last >= ?), 0) live, (SELECT COUNT(*) FROM results) shared, (SELECT events FROM budget WHERE day = ?) today FROM visitors', [now - 5 * 60e3, Math.floor(now / DAY)]);

  const daily = Array.from({length: days}, (_, i) => ({day: new Date((today - days + 1 + i) * DAY).toISOString().slice(0, 10), fresh: 0, returning: 0, rounds: {}}));
  const at = (d) => daily[d - (today - days + 1)];
  for (const r of await db.all(`SELECT d, SUM(d = f) fresh, SUM(d > f) back FROM (SELECT DISTINCT ${day('ts')} d, visitor, ${day('v.first')} f
      FROM events JOIN visitors v ON v.id = visitor WHERE name = 'open' AND ts >= ?${who}) GROUP BY d`, [from, ...W(from)])) if (at(r.d)) Object.assign(at(r.d), {fresh: r.fresh, returning: r.back});
  for (const r of await db.all(`SELECT ${day('ts')} d, game, COUNT(*) n FROM events WHERE name = 'end' AND ts >= ?${mine} GROUP BY 1, 2`, [from, ...G])) if (at(r.d)) at(r.d).rounds[r.game] = r.n;

  // how far visitors get
  const again = await one(`SELECT COUNT(*) n FROM (SELECT visitor FROM events WHERE name = 'end' AND ts >= ?${mine} GROUP BY visitor HAVING COUNT(*) > 1)`, [from, ...G]);
  const ok = ` AND ${prop('ok')} = 1`, cam = " AND method = 'camera'";
  const funnel = [['Opened the page', total.visitors], ['Picked a game', await people('pick')], ['Started a round', await people('start')], ['Finished a round', await people('end')], ['Played again', again.n]];
  const camera = [['Chose the tongue', await people('input', cam)], ['Camera on', await people('camera', ok)], ['Warm-up read', await people('warmup', ok)], ['Finished a round', await people('end', cam)]];

  // came back: of visitors first seen in the period, long enough ago to judge
  const cameBack = async (lo, hi) => {
    const until = (today - hi + 1) * DAY - off;
    const {base} = await one(`SELECT COUNT(DISTINCT visitor) base FROM events JOIN visitors v ON v.id = visitor WHERE name = 'open' AND ts >= ? AND v.first >= ? AND v.first < ?${who}`, [from, from, until, ...W(from)]);
    const {back} = await one(`SELECT COUNT(DISTINCT visitor) back FROM events JOIN visitors v ON v.id = visitor WHERE name = 'open' AND ts >= ? AND v.first >= ? AND v.first < ?
        AND ${day('ts')} BETWEEN ${day('v.first')} + ${lo} AND ${day('v.first')} + ${hi}${who}`, [from, from, until, ...W(from)]);
    return {base, back};
  };
  const day1 = await cameBack(1, 1), week = await cameBack(1, 7);

  const scores = new Map((await middle(`${prop('score')} x FROM events WHERE name = 'end' AND ts >= ?${mine}`, [from, ...G], 'game')).map((r) => [r.g, r.x]));
  const shared = new Map((await db.all(`SELECT game, COUNT(DISTINCT session) n FROM events WHERE name = 'share' AND ts >= ?${mine} GROUP BY game`, [from, ...G])).map((r) => [r.game, r.n]));
  const perGame = (await db.all(`SELECT game id, COUNT(*) rounds, COUNT(DISTINCT visitor) players, MAX(${prop('score')}) top, AVG(${prop('reason')} = 'time') survived, AVG(method = 'camera') tongue
      FROM events WHERE name = 'end' AND ts >= ?${mine} GROUP BY game ORDER BY rounds DESC`, [from, ...G])).map((r) => ({...r, score: scores.get(r.id) ?? null, shared: shared.get(r.id) || 0}));

  const group = (col) => db.all(`SELECT COALESCE(${col}, '') name, COUNT(DISTINCT visitor) n FROM events WHERE name = 'open' AND ts >= ?${who} GROUP BY 1 ORDER BY n DESC, 1 LIMIT 8`, [from, ...W(from)]);
  const breakdown = {device: await group('device'), os: await group('os'), browser: await group('browser'), country: await group('country'), lang: await group('lang'), from: await group("COALESCE(NULLIF(source, ''), ref)")};

  const q = (x, name, more = '') => middleOf(`${x} x FROM events WHERE name = '${name}' AND ts >= ?${more}${who}`, [from, ...W(from)]);
  const quality = {
    fps: await q(`NULLIF(${prop('fps')}, 0)`, 'end', mine ? ` AND game = '${only}'` : ''), load: await q(prop('ms'), 'model'),
    stay: await middleOf(`MAX(${prop('seconds')}) x FROM events WHERE name = 'leave' AND ts >= ?${who} GROUP BY session`, [from, ...W(from)]),
    warmup: {in: await q(prop('in'), 'warmup'), straight: await q(prop('straight'), 'warmup'), left: await q(prop('left'), 'warmup'), right: await q(prop('right'), 'warmup')},
    refused: Object.fromEntries((await db.all(`SELECT ${prop('reason')} reason, COUNT(*) n FROM events WHERE name = 'camera' AND ts >= ? AND ${prop('ok')} = 0${who} GROUP BY 1`, [from, ...W(from)])).map((r) => [r.reason, r.n])),
  };
  const errors = await db.all(`SELECT ${prop('where')} place, ${prop('message')} message, COUNT(*) n, COUNT(DISTINCT visitor) visitors, MAX(ts) latest
      FROM events WHERE name = 'error' AND ts >= ?${who} GROUP BY 1, 2 ORDER BY n DESC LIMIT 10`, [from, ...W(from)]);
  const games = (await db.all("SELECT DISTINCT game FROM events WHERE name = 'pick' AND ts >= ? AND game IS NOT NULL ORDER BY game", [from])).map((r) => r.game);
  return {days, game: only, games, total, previous, live: all.live, ever: all.ever, shared: all.shared, full: (all.today || 0) >= EVENTS_A_DAY, daily, funnel, camera, day1, week, perGame, breakdown, quality, errors};
}
