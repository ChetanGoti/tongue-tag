// Gets the third-party files the games need and puts them in web/ (they are not in git).
//
//   npm run setup
//
// Every file is fixed to one version and checked against its SHA-256 before use. Files already in
// third-party/ are reused. Needs Python 3 for the last step (standard library only).
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HF = 'https://huggingface.co/google/', NPM = 'https://cdn.jsdelivr.net/npm/@litertjs/';
const GLR = HF + 'glr-v4/resolve/e7139c988ea7c1c6f0fc481fc0a5d7198f0f217a/v4_0/tflite/glr_head_small/';
const hex = (b64) => Buffer.from(b64, 'base64').toString('hex');
const wasm = (name, hash) => [`litertjs-core-2.6.0/package/wasm/litert_wasm_${name}`, `${NPM}core@2.6.0/wasm/litert_wasm_${name}`, hex(hash)];

const FILES = [
  ['gnm-v4/glr_edge_xxs.tflite', GLR + 'model.tflite', '3bc19356b095dd4973e9781c771eb0838787f7dc5c3e1544b56c7670d01cb174'],
  ['gnm-v4/glr_edge_xxs_metadata.json', GLR + 'metadata.json', '6e3426d4e9d84eeef0fc6fd29b00ed01ce7ea57d7da85e729a00c16bf41102b2'],
  ['gnm-v4/gnm_head.npz', HF + 'gnm-v4/resolve/e79c193317f634d9d608118cd15035fe7ed69a03/v4_0/gnm_head.npz', '89bfb586614cf9baf7afbbe552877d6e96ea9d1877117fb8d01ebca0b0a2fc44'],
  ['litertjs-core-2.6.0/package/dist/index.js', NPM + 'core@2.6.0/dist/index.js', hex('l8eVgx5nMQBV+kwQ09J+J1bPmyBNH1OFLSoSlrCfCXE=')],
  ['litertjs-wasm-utils-2.6.0/package/dist/index.js', NPM + 'wasm-utils@2.6.0/dist/index.js', hex('4OILwoqwAaxzLPQNFbbuvST7Derrle66UQD1HuvwFfI=')],
  wasm('compat_internal.js', 'z/t767lBHiFg1xHM/wDDkhsAMaZqaS9YwlzoIEt+xUE='), wasm('compat_internal.wasm', 'QZADMjjlPshrgyutRkmFGtERAlwibBaIz64g4fj+iSY='),
  wasm('internal.js', 'Q7yMZrQ+BGMDN8kO3OoWsTOp9UPQCOSWoVUNOiKbyaw='), wasm('internal.wasm', 'E9t2jeXHoIdRfkagFyyBECp5g70Vnm5HsKC5M7rmABQ='),
  wasm('jspi_internal.js', 'r0S8vab7d7+0jQvd/9vGto2p95h0gb9PXof/fM5THvg='), wasm('jspi_internal.wasm', 'JHdvlBcPCtglz/hpegVzrasiWCdshh20m/X55yuVwpE='),
  wasm('threaded_internal.js', 'iPnN6Uo//ZBvw1qcd+3tbufhaNFJt2NEmYztNjX0f8E='), wasm('threaded_internal.wasm', 'Yl9VVk6Gnnu02KFNEuo4KGj0rTJVXw9nC5RCKCJhESA='),
];

const keep = (f) => path.join(ROOT, 'third-party', f), web = (f) => path.join(ROOT, 'web', f);
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
await Promise.all(FILES.map(async ([file, url, hash]) => {
  const out = keep(file);
  if (existsSync(out)) {
    if (sha(readFileSync(out)) === hash) return;
    throw new Error(`third-party/${file} is not the expected file. Move it away and run this again.`);
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== hash) throw new Error(`${url} is not the expected file`);
  mkdirSync(path.dirname(out), {recursive: true});
  writeFileSync(out + '.part', buf); renameSync(out + '.part', out);
  console.log(`downloaded ${file} (${(buf.length / 1e6).toFixed(1)} MB)`);
}));

for (const d of ['vendor/litert/core', 'vendor/litert/wasm', 'vendor/litert/wasm-utils', 'model', 'data']) mkdirSync(web(d), {recursive: true});
// import maps don't work inside a worker, so the one bare import becomes a relative one
const core = readFileSync(keep('litertjs-core-2.6.0/package/dist/index.js'), 'utf8').replace('from "@litertjs/wasm-utils"', 'from "../wasm-utils/index.js"');
writeFileSync(web('vendor/litert/core/index.js'), core);
copyFileSync(keep('litertjs-wasm-utils-2.6.0/package/dist/index.js'), web('vendor/litert/wasm-utils/index.js'));
for (const [f] of FILES) if (f.includes('/wasm/')) copyFileSync(keep(f), web('vendor/litert/wasm/' + path.basename(f)));
copyFileSync(keep('gnm-v4/glr_edge_xxs.tflite'), web('model/glr_edge_xxs.tflite'));
execFileSync('python3', [path.join(ROOT, 'tools/export_head.py'), keep('gnm-v4/gnm_head.npz'), keep('gnm-v4/glr_edge_xxs_metadata.json'), web('data')], {stdio: 'inherit'});
console.log('Ready. Start with: npm start');
