// Turns the pictures in art/inbox into game art.
//
//   npm run art                 every picture that art/slots.json knows
//   npm run art -- frog-poses   just that one
//
// Removes the flat background colour, cuts a sheet into its pieces (reading order), trims,
// resizes, writes web/art/<game>/<piece>.webp and updates that game's manifest.json.
// Art that gets replaced is kept in art/previous. Needs ImageMagick and cwebp (both from Homebrew).
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, copyFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {findPieces, removeKey} from './art-pieces.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {about, ...slots} = JSON.parse(readFileSync(path.join(ROOT, 'art/slots.json')));
const inbox = path.join(ROOT, 'art/inbox'), tmp = mkdtempSync(path.join(tmpdir(), 'tongue-art-'));
const magick = (args, input) => execFileSync('magick', args, {input, maxBuffer: 1 << 30});
const only = process.argv.slice(2);
for (const n of only) if (!slots[n]) { console.error(`Unknown picture "${n}". Known: ${Object.keys(slots).join(', ')}`); process.exit(1); }

function readPixels(file) {
  const [w, h] = String(magick([file, '-auto-orient', '-format', '%w %h', 'info:'])).split(' ').map(Number);
  return {w, h, px: new Uint8ClampedArray(magick([file, '-auto-orient', '-colorspace', 'sRGB', '-alpha', 'on', '-depth', '8', 'rgba:-']))};
}

function publish(game, name, png, extra) {
  const dir = path.join(ROOT, 'web/art', game), out = path.join(dir, name + '.webp');
  if (existsSync(out)) {
    const old = path.join(ROOT, 'art/previous', game); mkdirSync(old, {recursive: true});
    copyFileSync(out, path.join(old, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.webp`));
  }
  execFileSync('cwebp', ['-quiet', '-q', '88', '-alpha_q', '95', png, '-o', out]);
  const mf = path.join(dir, 'manifest.json'), m = JSON.parse(readFileSync(mf));
  m.sprites[name] = {file: name + '.webp', ...extra};
  writeFileSync(mf, JSON.stringify(m, null, 1) + '\n');
}

let failed = 0, made = 0;
for (const [name, slot] of Object.entries(slots)) {
  if (only.length && !only.includes(name)) continue;
  const found = existsSync(inbox) && readdirSync(inbox).find((f) => /\.(png|jpe?g|webp)$/i.test(f) && path.parse(f).name === name);
  if (!found) { console.log(`waiting   ${name}: put the picture in art/inbox/${name}.png`); continue; }
  const file = path.join(inbox, found);
  try {
    if (slot.whole) {
      const png = path.join(tmp, name + '.png');
      magick([file, '-auto-orient', '-resize', `${slot.width}x>`, png]);
      publish(slot.game, slot.whole, png, {});
      console.log(`done      ${name}: ${slot.whole}`); made++;
      continue;
    }
    const img = readPixels(file);
    removeKey(img, slot.key);
    const pieces = findPieces(img, slot.sprites.length);
    if (pieces.length !== slot.sprites.length) throw new Error(`expected ${slot.sprites.length} separate pieces, found ${pieces.length}. They may touch each other, or the background is not one flat ${slot.key}.`);
    const whole = path.join(tmp, name + '.png');
    magick(['-size', `${img.w}x${img.h}`, '-depth', '8', 'rgba:-', whole], Buffer.from(img.px.buffer));
    slot.sprites.forEach((s, i) => {
      const {x, y, w, h} = pieces[i], png = path.join(tmp, `${name}-${s.name}.png`);
      magick([whole, '-crop', `${w}x${h}+${x}+${y}`, '+repage', '-resize', s.height ? `x${s.height}>` : `${s.width}x>`, png]);
      publish(slot.game, s.name, png, {...(s.size ? {size: s.size} : {}), ...(s.anchors ? {anchors: s.anchors} : {})});
    });
    console.log(`done      ${name}: ${slot.sprites.map((s) => s.name).join(', ')}`); made++;
  } catch (e) { failed++; console.error(`problem   ${name}: ${e.message}`); }
}
rmSync(tmp, {recursive: true, force: true});       // only this run's own temporary files
console.log(`${made} pictures used.`);
process.exit(failed ? 1 : 0);
