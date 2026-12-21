// The picture of a result, 1200 x 630, with the seal. Used by the share screen and by /r/<id>.
import {gameById} from './games/index.js';

const W = 1200, H = 630, PLUM = '#531f2e';
export const MODE_TEXT = {tongue: 'Played by tongue only', keys: 'Played with the arrow keys', finger: 'Played with a finger', hand: 'Played by hand'};
const RING = {tongue: 'PLAYED BY TONGUE ONLY', keys: 'PLAYED WITH ARROW KEYS', finger: 'PLAYED WITH A FINGER', hand: 'PLAYED BY HAND'};

const picture = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('picture missing')); i.src = src; });

// result: {game, mode, score, combo, link}. link is left out when the server gave no seal.
export async function drawCard({game: id, mode, score, combo, link}) {
  const game = gameById(id), t = game.theme;
  const [art] = await Promise.all([picture(new URL('../' + game.card, import.meta.url)),
    document.fonts.load(`400 60px ${t.font}`, 'A1'), document.fonts.load('800 60px "Baloo 2"', 'A1')]);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = t.page; g.fillRect(0, 0, W, H);

  // the game's picture, with the same curved edge as on the first screen
  const x0 = 520, s = Math.max((W - x0) / art.width, H / art.height);
  g.save();
  g.beginPath(); g.moveTo(x0 + 60, 0); g.quadraticCurveTo(x0 - 30, H / 2, x0 + 60, H); g.lineTo(W, H); g.lineTo(W, 0); g.clip();
  g.drawImage(art, x0 + (W - x0 - art.width * s) / 2, (H - art.height * s) / 2, art.width * s, art.height * s);
  g.restore();

  g.fillStyle = PLUM; g.beginPath(); g.roundRect(56, -30, 232, 92, 24); g.fill();
  g.fillStyle = '#fff1ea'; g.textBaseline = 'alphabetic'; g.font = '800 34px "Baloo 2"'; g.fillText('Tongue Tag', 82, 44);

  g.fillStyle = t.ink; g.font = `${game.id === 'frog' ? 400 : 800} 66px ${t.font}`; g.fillText(game.title, 56, 152);
  const number = String(score);
  g.fillStyle = t.accent; g.font = `${game.id === 'frog' ? 400 : 800} ${number.length > 2 ? 200 : 240}px ${t.font}`; g.fillText(number, 50, 375);
  g.fillStyle = t.ink; g.font = '800 38px "Baloo 2"'; g.fillText(score === 1 ? 'point' : 'points', 58, 428);
  g.font = '600 30px "Baloo 2"'; g.fillText(`Longest streak ${combo}`, 58, 474);
  g.font = '800 27px "Baloo 2"'; g.fillText((link || location.origin).replace(/^https?:\/\//, ''), 58, 582);

  if (link) seal(g, 640, 430, 128, mode);
  else { g.font = '800 27px "Baloo 2"'; g.fillText(MODE_TEXT[mode], 58, 526); }
  return c;
}

function seal(g, x, y, r, mode) {
  const won = mode === 'tongue', fill = won ? '#ee8494' : '#e9dcc3', line = PLUM;
  g.save(); g.translate(x, y); g.rotate(-0.16);
  const n = 26, edge = (R, d) => { g.beginPath(); for (let i = 0; i <= 260; i++) { const a = i / 260 * Math.PI * 2, q = R + d * Math.cos(a * n); g.lineTo(Math.cos(a) * q, Math.sin(a) * q); } g.closePath(); };
  g.fillStyle = 'rgba(30, 12, 20, 0.28)'; g.save(); g.translate(5, 8); edge(r, 5); g.fill(); g.restore();
  g.fillStyle = fill; edge(r, 5); g.fill(); g.strokeStyle = line; g.lineWidth = 5; g.stroke();
  g.lineWidth = 3; g.beginPath(); g.arc(0, 0, r * 0.6, 0, 7); g.fillStyle = '#fff1ea'; g.fill(); g.stroke();

  // words around the ring, spread evenly over the whole circle
  const words = RING[mode] + '  ★  ';
  g.fillStyle = line; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 30, sum;
  do { g.font = `800 ${--size}px "Baloo 2"`; sum = [...words].reduce((w, ch) => w + g.measureText(ch).width, 0); } while (sum > 2 * Math.PI * r * 0.78 && size > 12);
  const space = (2 * Math.PI * r * 0.78 - sum) / words.length;
  let a = -Math.PI / 2 - (sum / 2) / (r * 0.78);
  for (const ch of words) {
    const w = (g.measureText(ch).width + space) / (r * 0.78);
    g.save(); g.rotate(a + w / 2 + Math.PI / 2); g.fillText(ch, 0, -r * 0.785); g.restore(); a += w;
  }

  g.lineJoin = g.lineCap = 'round'; g.lineWidth = 5;
  if (won) {                                   // an open mouth with its tongue out
    g.fillStyle = PLUM; g.beginPath(); g.ellipse(0, -16, 50, 27, 0, 0, 7); g.fill();
    g.fillStyle = '#ee8494'; g.beginPath(); g.moveTo(-24, -10); g.lineTo(-24, 30); g.arc(0, 30, 24, Math.PI, 0, true); g.lineTo(24, -10); g.closePath(); g.fill(); g.stroke();
    g.lineWidth = 4; g.beginPath(); g.moveTo(0, -6); g.lineTo(0, 30); g.stroke();
    g.fillStyle = '#fff1ea'; g.beginPath(); g.roundRect(-28, -39, 56, 11, 5); g.fill();
  } else if (mode === 'keys') {
    for (const [kx, ky, turn] of [[0, -24, 0], [-40, 18, -1], [0, 18, 2], [40, 18, 1]]) {
      g.fillStyle = fill; g.beginPath(); g.roundRect(kx - 17, ky - 17, 34, 34, 7); g.lineWidth = 4; g.fill(); g.stroke();
      g.save(); g.translate(kx, ky); g.rotate(turn * Math.PI / 2); g.fillStyle = line; g.beginPath(); g.moveTo(0, -8); g.lineTo(8, 6); g.lineTo(-8, 6); g.closePath(); g.fill(); g.restore();
    }
  } else {                                     // a pointing finger
    g.fillStyle = fill; g.beginPath(); g.roundRect(-14, -50, 26, 70, 13); g.fill(); g.stroke();
    g.beginPath(); g.roundRect(-30, 4, 64, 44, 16); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(10, 6); g.lineTo(10, 22); g.moveTo(22, 6); g.lineTo(22, 22); g.stroke();
  }
  g.restore();
}
