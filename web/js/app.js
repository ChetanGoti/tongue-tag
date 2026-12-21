// The shell around the games: picking one, choosing how to play, warm-up, playing, results.
// Screens: welcome (first visit only), home, setup, warm, count, play, paused, results, share (on <body data-screen>).
import {GAMES, gameById} from './games/index.js';
import {ROUND_SECONDS, HEARTS, multiplier} from './games/round.js';
import {loadArt} from './art.js';
import {fitCanvas, tongue, bezier} from './draw.js';
import {Input} from './input.js';
import {Sound} from './sound.js';
import {Warmup} from './warmup.js';
import {drawCard, MODE_TEXT} from './card.js';
import {remember, remembered, recall, forget} from './memory.js';

// Some ad blockers refuse this file. That is the player's choice: the game runs, nothing is counted.
const {Analytics} = await import('./analytics.js').catch(() => ({Analytics: class { blocked = true; on = false; waiting = false; track() {} flush() {} }}));

const $ = (id) => document.getElementById(id);
const LOCAL = ['127.0.0.1', 'localhost'].includes(location.hostname);
const DEV_LOG = LOCAL && !new URLSearchParams(location.search).has('nolog');
const devLog = (name, data) => DEV_LOG && fetch('/log/' + name, {method: 'POST', body: JSON.stringify(data)}).catch(() => {});
const TOUCH = matchMedia('(pointer: coarse)').matches;

const stage = $('stage'), g = stage.getContext('2d');
const input = new Input(stage), sound = new Sound(), stats = new Analytics();
const best = (id) => Number(localStorage.getItem('tt-best-' + id) || 0);

const app = {
  screen: 'home', game: null, module: null, view: null, rules: null, ready: null,
  face: null, renderer: null, warmup: null, count: 0, rounds: 0, lost: 0,
  choice: null, hold: 0, holdLane: null, returnTo: null,
};
if (LOCAL) window.tongueTag = {app, input, stats};
// In a tongue round, keys and touch are switched off, so the seal can say "tongue only".
input.active = () => ['play', 'count'].includes(app.screen) && input.method !== 'camera';

// ---- screens ------------------------------------------------------------------------------

function show(screen) {
  app.screen = screen; app.hold = 0; app.holdLane = null;
  document.body.dataset.screen = screen;
  $('home').hidden = !['home', 'welcome'].includes(screen);
  $('home').inert = screen === 'welcome';
  $('hud').hidden = !['play', 'count', 'paused'].includes(screen);
  $('warm').hidden = screen !== 'warm';
  $('count').hidden = screen !== 'count';
  $('say').hidden = true;
  $('me').hidden = !(app.face && !app.face.stopped && input.method === 'camera' && ['warm', 'count', 'play', 'paused', 'results'].includes(screen));
  if (!['welcome', 'setup', 'paused', 'results', 'share'].includes(screen)) $('panel').hidden = true;
}

function theme(game) {
  const t = game?.theme, r = document.documentElement.style;
  document.body.dataset.game = game?.id || '';
  for (const [name, key] of [['--font', 'font'], ['--ink', 'ink'], ['--panel', 'panel'], ['--panel-ink', 'panelInk'],
                             ['--accent', 'accent'], ['--accent-ink', 'accentInk'], ['--page', 'page']]) {
    if (t) r.setProperty(name, t[key]); else r.removeProperty(name);
  }
}

// One dialog for everything. body: strings or elements; buttons: [{text, main, go}]
function panel({title, body = [], buttons = [], foot = '', bar = null}) {
  $('panel-title').textContent = title;
  $('panel-body').replaceChildren(...body.map((b) => {
    if (typeof b !== 'string') return b;
    const p = document.createElement('p'); p.textContent = b; return p;
  }));
  $('panel-buttons').replaceChildren(...buttons.map((b) => {
    const el = document.createElement('button');
    el.textContent = b.text; el.className = b.main ? 'main' : b.half ? 'half' : '';
    el.onclick = () => { sound.unlock(); b.go(); };
    return el;
  }));
  const halves = $('panel-buttons').querySelectorAll('.half');
  if (halves.length % 2) halves[halves.length - 1].classList.add('alone');
  $('panel-foot').textContent = foot;
  $('panel-bar').hidden = bar === null;
  $('panel').hidden = false;
  ($('panel-buttons').querySelector('.main') || $('panel-title')).focus({preventScroll: true});
}

function goHome() {
  app.game = app.view = app.rules = null;
  theme(null);
  for (const door of $('doors').children) {
    const b = best(door.dataset.id);
    door.querySelector('.best').textContent = b ? `Your best: ${b}` : '';
  }
  const tongueReady = input.method === 'camera' && !!input.learnt;
  $('home').classList.toggle('tongue', tongueReady);
  $('home-hint').textContent = tongueReady ? 'Point your tongue at a game and hold' : 'Pick a game';
  app.choice = null; choose(null);
  show('home');
}

function choose(i) {
  app.choice = i;
  [...$('doors').children].forEach((d, k) => d.classList.toggle('on', k === i));
}

const CUES = {1: ['out'], 2: ['left', 'right'], 3: ['left', 'straight', 'right']};
const stacked = matchMedia('(max-aspect-ratio: 4/5)');
for (const [i, game] of GAMES.entries()) {
  const d = document.createElement('button');
  d.className = game.cardBeside ? 'door beside' : 'door'; d.dataset.id = game.id;
  d.style.cssText = `--font:${game.theme.font};--ink:${game.theme.ink};--page:${game.theme.page};--focus:${game.cardFocus};--accent:${game.theme.accent};--accent-ink:${game.theme.accentInk}`;
  const img = new Image(); img.src = game.card; img.alt = '';
  const label = document.createElement('span'); label.className = 'label';
  for (const [tag, cls, text] of [['b', '', game.title], ['span', 'line', game.line], ['span', 'best', ''], ['span', 'cue', `Tongue ${CUES[GAMES.length]?.[i] || ''}`]]) {
    const el = document.createElement(tag); if (cls) el.className = cls; el.textContent = text; label.append(el);
  }
  d.append(img, label);
  d.onpointerenter = d.onfocus = () => choose(i);
  d.onpointerleave = d.onblur = () => choose(null);
  d.onclick = () => { sound.unlock(); pick(game); };
  $('doors').append(d);
}
$('corner').style.setProperty('--c0', GAMES[0].theme.ink);
$('corner').style.setProperty('--c1', GAMES[GAMES.length - 1].theme.ink);

// ---- choosing how to play -----------------------------------------------------------------

async function pick(game) {
  stats.track('pick', {game: game.id});
  app.game = game;
  theme(game);
  $('game-title').textContent = game.title;
  show('setup');
  app.ready = Promise.all([game.load(), loadArt(game.id)]).then(([module, art]) => {
    if (app.game !== game) return;
    app.module = module; app.view = new module.View(art); app.rules = module.createRules();
  });
  if (input.method && (input.method !== 'camera' || (input.learnt && !app.face.stopped))) {
    if (await artReady()) startRound();
    return;
  }
  askHow();
}

async function artReady() {
  try { await app.ready; return true; } catch (e) {
    stats.track('error', {where: 'art', message: e.message.slice(0, 120)});
    panel({title: 'The game did not load', body: ['Check your connection, then try again.'],
           buttons: [{text: 'Try again', main: true, go: () => pick(app.game)}, {text: 'Back', go: goHome}]});
    return false;
  }
}

function askHow(problem = '') {
  const {game} = app;
  show('setup');
  panel({
    title: game.title,
    body: problem ? [problem] : [game.how],
    buttons: [
      {text: problem ? 'Try the camera again' : 'Play with my tongue', main: true, go: () => useTongue()},
      ...(remembered() ? [{text: 'New player? Do the six faces', go: () => useTongue(true)}] : []),
      {text: TOUCH ? 'Play with my finger' : 'Play with the arrow keys', go: useHands},
      {text: 'Back', go: goHome},
    ],
    foot: 'Your tongue is read through the camera, right here in your browser. No picture, video or face data is uploaded.',
  });
}

async function useHands() {
  input.method = TOUCH ? 'touch' : 'keys';
  app.face?.stop();                                 // no tongue, no camera
  stats.track('input', {method: input.method});
  if (await artReady()) startRound();
}

// fresh: do the warm-up even when this browser remembers one
async function useTongue(fresh = false) {
  const {game} = app, bar = $('panel-bar').firstElementChild;
  stats.track('input', {method: 'camera'});
  if (app.face && !app.face.stopped) {              // the camera is already on
    input.useCamera();
    if (await artReady()) (input.learnt && !fresh ? startRound : startWarmup)();
    return;
  }
  panel({title: 'Getting ready', body: ['Allow the camera when your browser asks.', 'Getting the face model: 33 MB, only the first time.'], bar: true,
         buttons: [{text: 'Back', go: goHome}]});
  bar.style.width = '0';
  const t0 = performance.now();
  try {
    const {Face} = await import('./face.js');
    const camera = Face.camera();
    if (!app.face) {
      const loading = app.faceLoading ||= Face.load((got, total) => { bar.style.width = `${100 * got / total}%`; });
      camera.catch(() => {});
      loading.catch(() => { app.faceLoading = null; });
      app.face = await loading;
      const {HeadRenderer} = await import('./render.js');
      app.renderer = new HeadRenderer($('head'), app.face.head);
      stats.track('model', {ms: Math.round(performance.now() - t0), threads: app.face.threads});
    }
    const stream = await camera;
    if (app.game !== game || app.screen !== 'setup') { stream.getTracks().forEach((t) => t.stop()); return; }
    await app.face.attach($('video'), stream);
  } catch (e) {
    const denied = e.name === 'NotAllowedError', none = e.name === 'NotFoundError', busy = e.name === 'NotReadableError';
    const isCamera = denied || none || busy || e.name === 'OverconstrainedError';
    stats.track(isCamera ? 'camera' : 'error', isCamera ? {ok: false, reason: e.name} : {where: 'face', message: String(e.message).slice(0, 120)});
    if (app.game !== game || app.screen !== 'setup') return;
    askHow(denied ? 'The camera is blocked. Allow it for this page in your browser settings, then try again.'
      : none ? 'No camera was found on this device.'
      : busy ? 'Another app is using the camera. Close it, then try again.'
      : `The face tracker did not start: ${e.message}`);
    return;
  }
  stats.track('camera', {ok: true});
  input.useCamera(); input.forget();
  app.face.onCameraLost = () => { if (app.screen !== 'home') { app.view && askHow('The camera was switched off.'); } input.method = null; };
  app.face.run(onFace).catch((e) => {
    app.face.stop(); input.method = null;
    stats.track('error', {where: 'tracking', message: String(e.message).slice(0, 120)});
    if (app.game) askHow(`Face tracking stopped: ${e.message}`);
  });
  const known = fresh ? null : recall();
  if (!(await artReady())) return;
  if (!known) { startWarmup(); return; }
  input.learnt = known; app.known = true;
  stats.track('warmup', {ok: true, saved: true});
  startRound();
}

// ---- camera frames ------------------------------------------------------------------------

const playLog = [];
function onFace(frame) {
  input.see(frame);
  $('me').classList.toggle('lost', !frame);
  if (!frame) return;
  if (!$('me').hidden && !$('me').classList.contains('camera')) app.renderer.draw(app.face.head.positions, frame.pose, {mirror: true, zoom: 1.25});
  if (app.screen === 'warm') app.warmup.add(frame.features, frame.patch);
  else if (DEV_LOG && app.screen === 'play') {
    playLog.push({t: Math.round(performance.now()), f: frame.features, votes: input.votes.slice(), out: input.out, lane: input.lane});
    if (playLog.length % 90 === 0) devLog('play-latest.json', {game: app.game.id, cal: input.learnt?.cal, frames: playLog.slice(-900)});
  }
}

// ---- warm-up ------------------------------------------------------------------------------

function startWarmup() {
  input.forget();
  app.warmup = new Warmup(); app.lead = 1.6;
  $('me').classList.add('camera');
  show('warm');
}

function warmFrame(dt) {
  const w = app.warmup, me = $('me');
  if (app.lead > 0) {
    if (input.tracked) app.lead -= dt;
    $('warm-title').textContent = 'Six quick faces';
    $('warm-sub').textContent = input.tracked ? 'This teaches the game what your tongue looks like.' : 'Move until your whole face is in the circle.';
    me.dataset.want = ''; me.style.setProperty('--done', 0);
    if (app.lead > 0) return;
    w.t = 0; sound.play('tick');
  }
  const before = w.step;
  w.tick(dt, input.tracked);
  if (w.done) { finishWarmup(); return; }
  if (w.step !== before) sound.play('tick');
  const s = w.current;
  me.dataset.want = s.key;
  me.style.setProperty('--done', Math.min(1, w.t / s.s));
  $('warm-title').textContent = s.text;
  $('warm-sub').textContent = input.tracked ? s.sub : 'I can’t see your face. Move into the circle.';
}

function finishWarmup() {
  const w = app.warmup, r = w.result(), pct = (v) => Math.round(100 * v);
  $('me').dataset.want = ''; $('me').classList.remove('camera');
  const names = {in: 'tongue in', straight: 'straight', left: 'left', right: 'right'};
  devLog(`warmup-${Date.now()}.json`, {samples: w.samples, frames: w.frames, method: r?.method, featureAcc: r?.featureAcc, patchAcc: r?.patchAcc, ua: navigator.userAgent});
  stats.track('warmup', r ? {ok: true, method: r.method, ...Object.fromEntries(Object.entries(r.accuracy).map(([k, v]) => [k, pct(v)]))} : {ok: false});
  if (r) { input.learnt = r; input.votes = []; app.known = false; remember(r); }
  if (r && !r.weak.length) { startRound(); return; }
  show('setup');
  panel({
    title: r ? 'Some moves look alike' : 'I couldn’t see you well',
    body: [r ? `Hard to read: ${r.weak.map((k) => names[k]).join(', ')}. Bigger moves and more light on your face help.` : 'Face the light, keep your whole face in the circle, and try once more.'],
    buttons: [{text: 'Do the faces again', main: true, go: startWarmup}, ...(r ? [{text: 'Play anyway', go: startRound}] : []),
              {text: TOUCH ? 'Play with my finger' : 'Play with the arrow keys', go: useHands}],
  });
}

// ---- a round ------------------------------------------------------------------------------

function startRound() {
  app.rules = app.module.createRules(); app.view.puddles &&= [];
  app.count = 3.2; app.shown = null; app.lost = 0; app.rounds++;
  app.hands = input.method !== 'camera';
  input.by.clear(); app.seal = null;
  app.ticket = api('round', {game: app.game.id}).then((r) => r.ticket).catch(() => null);   // starts the server's clock
  $('hearts').dataset.n = '';
  show('count');
  $('count').replaceChildren(document.createElement('b'), document.createElement('span'));
  $('count').lastChild.textContent = !app.hands ? app.game.how
    : TOUCH ? 'Hold a finger on the left, middle or right of the screen.' : 'Hold the left, up or right arrow key to stick the tongue out.';
  hud();
}

function countFrame(dt) {
  app.count -= dt;
  const n = Math.ceil(app.count);
  if (n !== app.shown && n > 0 && n <= 3) { app.shown = n; $('count').firstChild.textContent = n; sound.play('tick'); }
  if (app.count <= 0) {
    sound.play('go'); show('play');
    stats.track('start', {game: app.game.id, method: input.method, round: app.rounds});
  }
}

const SOUNDS = {snap: 'snap', lick: 'lick', good: 'good', gold: 'gold', miss: 'miss', hurt: 'hurt', splat: 'splat', over: 'over'};
function playFrame(dt) {
  if (input.method === 'camera' && !input.tracked && !input.held.length) app.lost += dt; else app.lost = 0;
  const waiting = app.lost > 1;                     // the clock waits while the face is out of view
  $('say').hidden = !waiting;
  if (waiting) { $('say').textContent = 'Paused. I can’t see your face.'; return; }
  for (const e of app.rules.update(dt, input)) {
    app.view.event(e);
    if (SOUNDS[e.type]) sound.play(SOUNDS[e.type]);
    if (e.type === 'over') endRound(e.reason);
  }
  hud();
}

const HEART = '<svg viewBox="0 0 32 29" aria-hidden="true"><path d="M16 28C5 20 1 14.500 1 9a7.600 7.600 0 0 1 15-2.300A7.600 7.600 0 0 1 31 9c0 5.500-4 11-15 19z" fill="#e5484d" stroke="#8f1f2c" stroke-width="1.500"/><path d="M6 9.500A3.800 3.800 0 0 1 9 5.500" stroke="#ffc9c4" stroke-width="2.400" stroke-linecap="round" fill="none"/></svg>';
function hud() {
  const s = app.rules.state, m = multiplier(s.combo);
  $('score').textContent = s.score;
  $('combo').textContent = m > 1 ? `×${m}` : '';
  $('time').style.transform = `scaleX(${s.time / ROUND_SECONDS})`;
  $('time').parentElement.classList.toggle('low', s.time < 8);
  const h = $('hearts');
  if (h.dataset.n !== String(s.hearts)) {
    h.dataset.n = s.hearts; h.innerHTML = HEART.repeat(HEARTS);
    [...h.children].forEach((el, i) => el.classList.toggle('gone', i >= s.hearts));
    h.setAttribute('aria-label', `${s.hearts} of ${HEARTS} hearts left`);
  }
}

function endRound(reason) {
  const {game} = app, s = app.rules.state, old = best(game.id), isBest = s.score > old;
  if (isBest) localStorage.setItem('tt-best-' + game.id, s.score);
  stats.track('end', {game: game.id, method: input.method, score: s.score, reason, seconds: Math.round(ROUND_SECONDS - s.time), combo: s.bestCombo,
                      good: s.good, missed: s.missed, hurt: s.hurt, ...(input.method === 'camera' ? {fps: Math.round(app.face.fps)} : {})});
  stats.flush();
  app.wait = 0.9;           // let the last moment play out before the panel covers it
  app.result = {game, mode: input.mode, score: s.score, good: s.good, combo: s.bestCombo, seconds: Math.round(ROUND_SECONDS - s.time), title: game.over[reason], score: s.score, line: isBest && old ? `New best. The old one was ${old}.` : isBest ? 'Your first score to beat.' : old ? `Your best is ${old}.` : 'Nothing yet. Have another go.',
                detail: `${game.good}: ${s.good}. Longest streak: ${s.bestCombo}.`};
  show('results');
}

function showResult() {
  const {title, score, line, detail} = app.result, i = GAMES.indexOf(app.game), other = GAMES[(i + 1) % GAMES.length];
  const big = document.createElement('p'); big.className = 'big'; big.textContent = score;
  const how = document.createElement('p'); how.className = 'how ' + app.result.mode; how.textContent = MODE_TEXT[app.result.mode];
  panel({title, body: [big, how, line, detail],
         buttons: [{text: 'Play again', main: true, go: startRound}, {text: 'Share my score', go: share},
                   {text: `Play ${other.title}`, half: true, go: () => pick(other)}, {text: 'All games', half: true, go: goHome}],
         foot: input.method === 'camera' ? 'Or hold your tongue straight out to play again.' : ''});
  // a remembered tongue may not fit today's light: offer the way out where it is needed
  if (input.method === 'camera' && app.known && !app.result.good) {
    panel({title, body: [big, 'Did it miss your tongue? The light may be different from last time.'],
           buttons: [{text: 'Do the six faces again', main: true, go: startWarmup}, {text: 'Play again', half: true, go: startRound}, {text: 'All games', half: true, go: goHome}]});
  }
}

// ---- sharing ------------------------------------------------------------------------------

async function api(name, body) {
  const res = await fetch('./api/' + name, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

async function share() {
  const {result} = app, back = {text: 'Back', half: true, go: () => { app.wait = 0; show('results'); showResult(); }};
  show('share');
  panel({title: 'Making your picture', body: ['One moment.'], buttons: [back]});
  // the server checks the round and gives it a page; without a server there is a picture but no seal
  app.seal ||= app.ticket.then((ticket) => api('result', {ticket, score: result.score, good: result.good, combo: result.combo, seconds: result.seconds, mode: result.mode}))
    .then((r) => location.origin + '/r/' + r.id).catch(() => { app.seal = null; return null; });
  const link = await app.seal;
  const canvas = await drawCard({game: result.game.id, mode: result.mode, score: result.score, combo: result.combo, link}).catch(() => null);
  const blob = canvas && await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
  if (app.screen !== 'share' || app.result !== result) return;

  const url = link || location.origin, points = `${result.score} ${result.score === 1 ? 'point' : 'points'}`;
  const text = result.mode === 'tongue' ? `I got ${points} in ${result.game.title} using nothing but my tongue 👅 Can you beat me?`
    : `I got ${points} in ${result.game.title}. Can your tongue beat that? 👅`;
  const file = blob && new File([blob], 'tongue-tag.png', {type: 'image/png'});
  const did = (how) => stats.track('share', {game: result.game.id, method: input.method, how});
  const say = (words) => { $('panel-foot').textContent = words; };
  const send = async () => {
    try { await navigator.share({files: [file], text: `${text} ${url}`}); did('device'); }
    catch (e) { if (e.name !== 'AbortError') say('Sharing did not work here. Copy the link or save the picture instead.'); }
  };
  const post = () => { open(`https://x.com/intent/post?${new URLSearchParams({text, url})}`, '_blank', 'noopener'); did('post'); };
  const copy = async () => { try { await navigator.clipboard.writeText(`${text} ${url}`); say('Copied. Paste it anywhere.'); did('copy'); } catch { say(url); } };
  const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'tongue-tag.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); did('save'); };
  const native = file && navigator.canShare?.({files: [file]}) && TOUCH;
  if (canvas) { canvas.className = 'card'; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `${points} in ${result.game.title}. ${MODE_TEXT[result.mode]}.`); }
  panel({
    title: 'Share your score', body: canvas ? [canvas] : [text],
    buttons: [...(native ? [{text: 'Send to friends', main: true, go: send}, {text: 'Post on X', half: true, go: post}] : [{text: 'Post on X', main: true, go: post}]),
              {text: 'Copy link', half: true, go: copy}, ...(blob ? [{text: 'Save picture', half: true, go: save}] : []), back],
    foot: link ? 'The seal is on a public page with this score. It has no name and no picture of you.' : 'The server could not check this round, so there is no seal this time.',
  });
}

function pause() {
  if (app.screen !== 'play') return;
  show('paused');
  panel({title: 'Paused', buttons: [{text: 'Keep playing', main: true, go: () => show('play')},
    ...(input.method === 'camera' ? [{text: 'Do the six faces again', go: startWarmup}] : []),
    {text: 'Change controls', go: () => askHow()}, {text: 'All games', go: goHome}]});
}
$('pause').onclick = pause;
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || app.screen === 'welcome') return;
  if (app.screen === 'play') pause(); else if (app.screen === 'paused') show('play'); else if (app.screen === 'share') { app.wait = 0; show('results'); showResult(); } else if (app.screen === 'setup' || !$('panel').hidden) goHome();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

$('me-swap').onclick = () => {
  const cam = $('me').classList.toggle('camera');
  $('me-swap').setAttribute('aria-label', cam ? 'Show the 3D head instead of the camera' : 'Show the camera instead of the 3D head');
};

// ---- sound, about -------------------------------------------------------------------------

const soundLabel = () => { $('sound').textContent = sound.on ? 'Sound is on' : 'Sound is off'; };
$('sound').onclick = () => { sound.unlock(); sound.toggle(); soundLabel(); };
soundLabel();

$('about').onclick = function about() {
  const a = (text, href) => Object.assign(document.createElement('a'), {textContent: text, href, target: '_blank', rel: 'noopener'});
  const credits = document.createElement('p');
  credits.append('Face tracking: ', a('Google GNM', 'https://google.github.io/GNM/'), ' and LiteRT.js. ', a('Licences', './licenses.txt'), '. ', a('Source code on GitHub', $('github').href), '.');
  show('setup');
  panel({
    title: 'About and privacy',
    body: ['The camera picture is read on this device and never sent. The warm-up keeps small samples of your mouth in this browser, so you don’t have to repeat it. The face model comes from Hugging Face, which sees that download like any other website would.',
           stats.blocked ? 'Your browser or an ad blocker asks not to be tracked, so your visits are not counted.'
             : `To see how many people play, the page counts visits, rounds and scores under a random number, with your type of device and browser. No name, no pictures. A score you share gets its own public page. Counting is ${stats.on ? 'on' : 'off'}.`,
           credits],
    buttons: [...(stats.blocked ? [] : [{text: stats.on ? 'Stop counting me' : 'Count me again', go: () => { stats.on = !stats.on; about(); }}]), ...(remembered() ? [{text: 'Delete my saved tongue', go: () => { forget(); input.forget(); about(); }}] : []), {text: 'Done', main: true, go: goHome}],
  });
};

// ---- the picker's tongue, and picking with your own ----------------------------------------

const pickerTip = {x: 0, y: 0, reach: 0, from: 0};
function pickerFrame(dt) {
  const c = $('picker'), {w, h} = fitCanvas(c), p = c.getContext('2d');
  p.clearRect(0, 0, w, h);
  const n = GAMES.length;
  if (input.method === 'camera' && input.learnt) {
    const i = !input.out ? null : n === 1 ? 0 : n === 2 ? (input.lane === 1 ? null : input.lane / 2) : input.lane;
    if (i !== app.holdLane) { app.holdLane = i; app.hold = 0; choose(i); }
    if (i !== null && (app.hold += dt) > 1.1) { pick(GAMES[i]); return; }
  }
  const i = app.choice, r = pickerTip;
  if (i !== null) {
    const box = $('doors').children[i].getBoundingClientRect(), s = w / innerWidth;
    const tx = (box.left + box.width / 2) * s, ty = (box.top + box.height * (stacked.matches ? 0.45 : 0.36)) * s;
    // stacked: a lower game gets its tongue from the line above it, so it doesn't cross the others
    const from = stacked.matches && i > 0 ? box.top * s : $('home').firstElementChild.offsetHeight * s * 0.6;
    if (from !== r.from) { r.from = from; r.reach = 0; }
    if (r.reach < 0.05) { r.x = tx; r.y = ty; }
    r.x += (tx - r.x) * Math.min(1, dt * 14); r.y += (ty - r.y) * Math.min(1, dt * 14);
  }
  r.reach += ((i === null ? 0 : 1) - r.reach) * Math.min(1, dt * 11);
  if (r.reach < 0.02) return;
  const root = [w / 2, r.from], tip = [root[0] + (r.x - root[0]) * r.reach, root[1] + (r.y - root[1]) * r.reach];
  const thick = Math.min(w, h) * 0.034;
  // hangs down and curls toward a game at the side; hangs straight when the game is right below
  const dy = tip[1] - root[1], bend = Math.min(1, Math.abs(tip[0] - root[0]) / Math.max(1, dy));
  tongue(p, bezier(root, [root[0] + (tip[0] - root[0]) * 0.1, root[1] + dy * (0.5 + 0.68 * bend)], tip, 30), (t) => thick * (1.25 - 0.35 * t),
         {line: '#7a2941', lineWidth: thick * 0.1, fill: '#ee8494', shade: '#d3617a', light: 'rgba(255,226,222,0.8)', groove: 'rgba(160,52,82,0.45)'});
}

// ---- main loop ----------------------------------------------------------------------------

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  input.read();
  if (app.screen === 'home') pickerFrame(dt);
  else if (app.view) {
    if (app.screen === 'warm') warmFrame(dt);
    else if (app.screen === 'count') countFrame(dt);
    else if (app.screen === 'play') playFrame(dt);
    else if (app.screen === 'results') {
      if (app.wait > 0) { if ((app.wait -= dt) <= 0) showResult(); }
      else if (input.method === 'camera') {
        app.hold = input.out && input.lane === 1 ? app.hold + dt : 0;
        const main = $('panel-buttons').querySelector('.main');
        if (main) main.style.boxShadow = app.hold ? `inset ${main.offsetWidth * Math.min(1, app.hold / 1.2)}px 0 rgba(255,255,255,0.35)` : '';
        if (app.hold > 1.2) startRound();
      }
    }
    const still = app.screen === 'paused' ? 0 : dt;
    if (app.view) app.view.draw(g, fitCanvas(stage), app.rules.state, still, input);
  }
  const me = $('me');
  if (!me.hidden && app.screen !== 'warm') { me.classList.toggle('out', input.out); me.dataset.lane = input.lane; }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

addEventListener('error', (e) => stats.track('error', {where: 'page', message: String(e.message).slice(0, 120)}));
stats.track('open');
const wanted = gameById(new URLSearchParams(location.search).get('game'));
const enter = () => { if (wanted) pick(wanted); else goHome(); };     // ?game=frog links straight to a game

const NOTICE = '2';      // raise it when the notice says something new: everyone sees it once more

// Shown once per browser, before anything else. Counting starts only after it has been answered.
function welcome() {
  goHome();
  show('welcome');
  stats.waiting = true;
  const done = (count) => () => {
    localStorage.setItem('tt-notice', NOTICE);
    stats.on = count;
    stats.waiting = false;
    enter();
  };
  const lead = document.createElement('p'); lead.className = 'lead';
  lead.textContent = 'Nothing from your camera is uploaded. No pictures, no video, no face data.';
  const counted = !stats.blocked && stats.on;
  panel({
    title: 'Your face stays private',
    body: [lead, 'All face detection happens in this browser, on your own device. The camera only turns on if you choose to play with your tongue. What it learns about your tongue is kept in this browser, and you can delete it.',
           ...(counted ? ['To see how many people play, we only count visits, rounds and scores, with the type of device and browser. No name, no account.'] : [])],
    buttons: [{text: 'Got it, let’s play', main: true, go: done(stats.on)}, ...(counted ? [{text: 'Play without being counted', go: done(false)}] : [])],
  });
}
if (localStorage.getItem('tt-notice') === NOTICE) enter(); else welcome();

// ---- the first moment ---------------------------------------------------------------------

// Everything shows at once: the loading screen stays until fonts and pictures are there (or 6 seconds).
const pause6 = new Promise((r) => setTimeout(r, 6000));
Promise.race([pause6, Promise.allSettled([
  ...GAMES.map((x) => document.fonts.load(`400 40px ${x.theme.font}`)), document.fonts.load('800 40px "Baloo 2"'),
  ...[...$('doors').querySelectorAll('img')].map((i) => i.decode()), wanted && app.ready,
])]).then(() => {
  $('loader').classList.add('done');
  setTimeout(() => $('loader').remove(), 350);
  // fetch the games themselves while the player is still choosing
  if (!navigator.connection?.saveData) setTimeout(() => { for (const x of GAMES) { x.load().catch(() => {}); loadArt(x.id).catch(() => {}); } }, 600);
});
