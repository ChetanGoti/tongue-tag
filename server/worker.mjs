// The same collector and dashboard on Cloudflare: D1 for the data, static assets for web/.
// Files in web/ are served without starting this code. See wrangler.jsonc and the README.
import page from './stats.html';
import {collect, report} from './collector.mjs';
import {PROTECT, HTTPS_ONLY, dashboard, addressKey} from './secure.mjs';
import {startRound, saveResult, findResult, resultPage} from './results.mjs';

const wrap = (d1) => ({
  all: async (sql, p = []) => (await d1.prepare(sql).bind(...p).all()).results,
  batch: (writes) => d1.batch(writes.map(([sql, p]) => d1.prepare(sql).bind(...p))),
});
const send = (status, body, type = 'application/json', more = {}) => new Response(body, {status, headers: {...PROTECT, 'Strict-Transport-Security': HTTPS_ONLY, 'Content-Type': type, 'Cache-Control': 'no-store', ...more}});

async function same(a, b) {
  const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = [await hash(a), await hash(b)];
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
}

async function allowed(req, url, key) {
  if (!key) return false;                       // no key set: nobody gets in
  let cookie = '';
  try { cookie = decodeURIComponent(/(?:^|; )stats=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1] || ''); } catch { /* not ours */ }
  return (await same(url.searchParams.get('key') || '', key)) || same(cookie, key);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), from = addressKey(req.headers.get('cf-connecting-ip') || '');
    const within = async (limit) => (await limit.limit({key: from})).success;
    const post = req.method === 'POST' && ['/api/events', '/api/round', '/api/result'].includes(url.pathname);
    if (post) {
      const origin = req.headers.get('origin');
      if (origin && origin !== url.origin) return send(403, '{}');
      if (!(await within({'/api/events': env.EVENTS_LIMIT, '/api/round': env.ROUND_LIMIT, '/api/result': env.RESULT_LIMIT}[url.pathname]))) return send(429, '{}');
      if (Number(req.headers.get('content-length')) > 64e3) return send(413, '{}');
      const text = await req.text();
      if (text.length > 64e3) return send(413, '{}');
      let data; try { data = JSON.parse(text); } catch { return send(400, '{}'); }
      if (url.pathname !== '/api/events') {
        if (!env.STATS_KEY) return send(503, '{}');
        const r = await (url.pathname === '/api/round' ? startRound(env.STATS_KEY, data) : saveResult(wrap(env.DB), env.STATS_KEY, data));
        return send(r.status, JSON.stringify(r.body));
      }
      const country = /^[A-Z]{2}$/.test(req.cf?.country || '') ? req.cf.country : null;
      const r = await collect(wrap(env.DB), data, {country});
      return send(r.status, JSON.stringify({stored: r.stored}));
    }
    if (!(await within(env.PAGE_LIMIT))) return send(429, 'Too many requests. Try again in a minute.', 'text/plain; charset=utf-8');
    if (url.pathname === '/stats' || url.pathname === '/api/stats') {
      if (!(await allowed(req, url, env.STATS_KEY))) return send(403, 'This page needs its key: open /stats?key=…', 'text/plain; charset=utf-8');
      if (url.pathname === '/stats') {
        if (!url.searchParams.has('key')) { const d = dashboard(page); return send(200, d.html, 'text/html; charset=utf-8', {'Content-Security-Policy': d.policy}); }
        return send(303, null, 'text/plain', {Location: '/stats', 'Set-Cookie': `stats=${encodeURIComponent(env.STATS_KEY)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=31536000`});
      }
      // The free plan limits how many rows are read a day, so an answer is reused for 5 minutes.
      const q = url.searchParams, ask = {days: Number(q.get('days')) || 30, tz: Number(q.get('tz')) || 0, game: q.get('game') || ''};
      const cacheKey = `${url.origin}/api/stats-cache?${new URLSearchParams(ask)}`, kept = await caches.default.match(cacheKey);
      if (kept) return send(200, kept.body);
      const body = JSON.stringify(await report(wrap(env.DB), ask));
      ctx.waitUntil(caches.default.put(cacheKey, new Response(body, {headers: {'cache-control': 'max-age=300'}})));
      return send(200, body);
    }
    if (url.pathname.startsWith('/r/') && ['GET', 'HEAD'].includes(req.method)) {
      const r = await findResult(wrap(env.DB), url.pathname.slice(3));
      return send(r ? 200 : 404, resultPage(r, url.origin), 'text/html; charset=utf-8');
    }
    return send(404, 'Not found', 'text/plain');
  },
};
