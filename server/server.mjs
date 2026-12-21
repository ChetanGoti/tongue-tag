// Runs the whole thing on one machine: the page, the statistics collector and the dashboard.
//
//   node server/server.mjs [--port 8791] [--host 127.0.0.1] [--db data/stats.db] [--logs <dir>]
//
// STATS_KEY=<secret> protects the dashboard (open /stats?key=<secret> once). Without a key the
// dashboard answers only on this computer. --logs saves the page's tongue numbers (development).
import http from 'node:http';
import {createReadStream, mkdirSync, writeFileSync, statSync, readFileSync} from 'node:fs';
import {timingSafeEqual, createHash, randomBytes} from 'node:crypto';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {SCHEMA, collect, report} from './collector.mjs';
import {PROTECT, PER_MINUTE, dashboard, addressKey} from './secure.mjs';
import {startRound, saveResult, findResult, resultPage} from './results.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.wasm': 'application/wasm', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'};

export function openDatabase(file) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), {recursive: true});
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  for (const sql of SCHEMA) db.exec(sql);
  const cache = new Map(), q = (sql) => cache.get(sql) || cache.set(sql, db.prepare(sql)).get(sql);
  // databases from before 2026-12-22 have events but no visitors yet
  db.exec('INSERT OR IGNORE INTO visitors (id, first, last) SELECT visitor, MIN(ts), MAX(ts) FROM events GROUP BY visitor');
  return {
    all: async (sql, p = []) => q(sql).all(...p),
    batch: async (writes) => { db.exec('BEGIN'); try { for (const [sql, p] of writes) q(sql).run(...p); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
    close: () => db.close(),
  };
}

const digest = (s) => createHash('sha256').update(String(s)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

export function createServer({db, logs = null, key = null}) {
  const secret = key || randomBytes(16).toString('hex');      // signs round tickets
  const hits = new Map();          // events per address and minute, in memory only
  setInterval(() => hits.clear(), 60e3).unref();

  const allowed = (req, url) => {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
      && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '') && !req.headers['x-forwarded-for'] && !req.headers['cf-connecting-ip'];
    if (!key) return local;
    const cookie = /(?:^|; )stats=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    return same(url.searchParams.get('key') || '', key) || same(decodeURIComponent(cookie || ''), key);
  };
  const body = (req, max) => new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) { reject(Object.assign(new Error('too large'), {status: 413})); req.destroy(); } else parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject);
  });

  return http.createServer(async (req, res) => {
    // Protections, and the cross-origin isolation that lets the face model use threads (4 times faster).
    for (const [k, v] of Object.entries(PROTECT)) res.setHeader(k, v);
    const send = (status, data, type = 'application/json') => { res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store'}); res.end(data); };
    try {
      const url = new URL(req.url, 'http://x');
      if (['/api/events', '/api/round', '/api/result'].includes(url.pathname) && req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) return send(403, '{}');
        const who = url.pathname + addressKey(req.socket.remoteAddress), n = (hits.get(who) || 0) + 1; hits.set(who, n);
        if (n > PER_MINUTE[url.pathname]) return send(429, '{}');
        let data; try { data = JSON.parse(await body(req, 64e3)); } catch (e) { return send(e.status || 400, '{}'); }
        if (url.pathname !== '/api/events') {
          const r = await (url.pathname === '/api/round' ? startRound(secret, data) : saveResult(db, secret, data));
          return send(r.status, JSON.stringify(r.body));
        }
        const country = /^[A-Z]{2}$/.test(req.headers['cf-ipcountry'] || '') ? req.headers['cf-ipcountry'] : null;
        const r = await collect(db, data, {country});
        return send(r.status, JSON.stringify({stored: r.stored}));
      }
      if (url.pathname === '/api/stats' || url.pathname === '/stats') {
        if (!allowed(req, url)) return send(403, 'This page needs its key: open /stats?key=…', 'text/plain; charset=utf-8');
        if (url.pathname === '/stats') {
          if (key && url.searchParams.has('key')) {
            res.writeHead(303, {'Set-Cookie': `stats=${encodeURIComponent(key)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`, Location: '/stats'});
            return res.end();
          }
          const d = dashboard(readFileSync(path.join(ROOT, 'server/stats.html'), 'utf8'));
          res.setHeader('Content-Security-Policy', d.policy);
          return send(200, d.html, TYPES['.html']);
        }
        const q = url.searchParams;
        return send(200, JSON.stringify(await report(db, {days: Number(q.get('days')), tz: Number(q.get('tz')), game: q.get('game')})));
      }
      if (url.pathname.startsWith('/r/') && req.method === 'GET') {
        const r = await findResult(db, url.pathname.slice(3));
        const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
        return send(r ? 200 : 404, resultPage(r, `${proto}://${req.headers.host}`), TYPES['.html']);
      }
      const log = /^\/log\/([A-Za-z0-9_-][A-Za-z0-9_.-]{0,79})$/.exec(url.pathname);
      if (log && req.method === 'POST') {
        if (!logs) return send(204);
        mkdirSync(logs, {recursive: true}); writeFileSync(path.join(logs, log[1]), await body(req, 32e6));
        return send(204);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, '{}');
      let file = path.join(WEB, path.normalize(decodeURIComponent(url.pathname)));
      if (file !== WEB && !file.startsWith(WEB + path.sep)) return send(404, 'Not found', 'text/plain');
      let st = statSync(file, {throwIfNoEntry: false});
      if (st?.isDirectory()) { file = path.join(file, 'index.html'); st = statSync(file, {throwIfNoEntry: false}); }
      if (!st || path.basename(file).startsWith('.')) return send(404, 'Not found', 'text/plain');
      const tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
      res.setHeader('ETag', tag); res.setHeader('Cache-Control', 'no-cache');      // kept, but checked each time
      if (req.headers['if-none-match'] === tag) { res.writeHead(304); return res.end(); }
      res.writeHead(200, {'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size});
      if (req.method === 'HEAD') return res.end();
      createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch (e) {
      if (!res.headersSent) send(e instanceof URIError || e.code === 'ERR_INVALID_URL' ? 400 : 500, '{}'); else res.destroy();
      if (!(e instanceof URIError)) console.error(e);
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {values: v} = parseArgs({options: {port: {type: 'string', default: '8791'}, host: {type: 'string', default: '127.0.0.1'}, db: {type: 'string', default: path.join(ROOT, 'data/stats.db')}, logs: {type: 'string'}}});
  const server = createServer({db: openDatabase(path.resolve(v.db)), logs: v.logs && path.resolve(v.logs), key: process.env.STATS_KEY || null});
  server.listen(Number(v.port), v.host, () => console.log(`Tongue Tag: http://${v.host}:${v.port}/\nStatistics:     http://${v.host}:${v.port}/stats`));
}
