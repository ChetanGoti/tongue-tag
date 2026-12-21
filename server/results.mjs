// Shared scores and their seal.
//
// 1. A round starts:  POST /api/round  -> a signed ticket {id, game, start time}. Nothing is stored.
// 2. A player shares: POST /api/result -> the ticket is checked, the score has to be possible in the
//    time that really passed, and the result is stored once under the ticket's id.
// 3. /r/<id> shows it. The link can't be edited to show another score or another way of playing.
//
// The game itself runs in the player's browser, so a skilled cheat can still send a made-up score.
// This stops edited links, edited pictures and instant scores, not someone rewriting the game.
import {GAMES, gameById} from '../web/js/games/index.js';
import {ROUND_SECONDS} from '../web/js/games/round.js';

export const MODES = {tongue: 'played by tongue only', keys: 'played with the arrow keys', finger: 'played with a finger', hand: 'played by hand'};
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';          // no look-alikes
const ID = /^[a-hjkmnp-z2-9]{10}$/;
const LONGEST = 2 * 3600e3;                                  // a paused round can still be shared for this long

const encode = (s) => new TextEncoder().encode(s);
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', encode('round:' + secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encode(text)));
}
function equal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function startRound(secret, body, now = Date.now()) {
  if (!gameById(body?.game)) return {status: 400, body: {}};
  const id = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => LETTERS[b % LETTERS.length]).join('');
  const text = `${id}.${body.game}.${now}`;
  return {status: 200, body: {ticket: `${text}.${await sign(secret, text)}`}};
}

const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

export async function saveResult(db, secret, body, now = Date.now()) {
  const no = (why) => ({status: 422, body: {why}});
  const parts = typeof body?.ticket === 'string' ? body.ticket.split('.') : [];
  if (parts.length !== 4 || !equal(await sign(secret, parts.slice(0, 3).join('.')), parts[3])) return no('ticket');
  const [id, game, start] = parts, {score, good, combo, seconds, mode} = body;
  if (!Object.hasOwn(MODES, mode) || !whole(seconds, ROUND_SECONDS)) return no('fields');
  const passed = now - Number(start);
  if (passed > LONGEST) return no('late');
  if (passed < seconds * 1000 - 1500) return no('time');                       // a 45-second round takes 45 seconds
  // at most 3 catches a second, 3 points each, times 5; the streak can't be longer than the catches
  if (!whole(good, 3 * seconds + 3) || !whole(combo, good) || !whole(score, 15 * good) || score < good) return no('score');
  await db.batch([['INSERT INTO results (id, ts, game, mode, score, good, combo) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING', [id, now, game, mode, score, good, combo]]]);
  return {status: 200, body: {id}};
}

export async function findResult(db, id) {
  if (!ID.test(id)) return null;
  const r = (await db.all('SELECT id, ts, game, mode, score, good, combo FROM results WHERE id = ?', [id]))[0];
  return r && gameById(r.game) && Object.hasOwn(MODES, r.mode) ? r : null;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The public page of one result. The picture is drawn in the browser by js/result.js.
export function resultPage(r, origin) {
  const o = esc(origin);
  const page = (title, text, inner, data = '', theme = '') => `<!DOCTYPE html>
<html lang="en"${theme}>
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${text}"><meta name="robots" content="noindex">
<meta property="og:title" content="${title}"><meta property="og:description" content="${text}">
<meta property="og:image" content="${o}/art/share.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="preload" href="/fonts/baloo2.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/result.css">
</head>
<body class="result">
<main${data}>${inner}</main>
</body>
</html>
`;
  if (!r) return page('Tongue Tag', 'Games you play by sticking your tongue out.', `
  <h1>This score doesn’t exist</h1><p>The link may be incomplete, or somebody made it up.</p>
  <a class="play" href="/">Play Tongue Tag</a>`);
  const g = GAMES.find((x) => x.id === r.game), points = `${r.score} ${r.score === 1 ? 'point' : 'points'}`;
  const date = new Date(r.ts).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
  const meaning = r.mode === 'tongue' ? 'For the whole round, keys and touch were switched off. Only a tongue in front of the camera could play.'
    : 'This round was played by hand. A tongue-only seal has to be earned with the camera on.';
  return page(`${esc(points)} in ${esc(g.title)}, ${MODES[r.mode]}`, r.mode === 'tongue' ? 'Sealed by Tongue Tag. Can your tongue beat it?' : 'Can your tongue beat it?', `
  <h1>${esc(points)} in ${esc(g.title)}, ${MODES[r.mode]}</h1>
  <div id="card"></div>
  <p><b>Sealed on ${esc(date)}.</b> ${meaning}</p>
  <a class="play" href="/?game=${esc(g.id)}&amp;utm_source=share">Beat this score</a>
  <a class="more" href="/?utm_source=share">See all games</a>
  <script type="module" src="/js/result.js"></script>`,
  ` data-result="${esc(JSON.stringify({id: r.id, game: r.game, mode: r.mode, score: r.score, combo: r.combo}))}"`,
  ` style="${esc(`--ink:${g.theme.ink};--accent:${g.theme.accent};--accent-ink:${g.theme.accentInk};--page:${g.theme.page};background:${g.theme.page}`)}"`);
}
