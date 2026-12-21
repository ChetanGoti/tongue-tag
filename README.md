# Tongue Tag

Games you play by sticking your tongue out. Your webcam reads your tongue, right in the browser, and nothing from the camera is ever uploaded.

**Play it: https://tonguetag.chetangoti.com**

![The first screen: pick Frog Pond or Meltdown by pointing your tongue at it](docs/screenshot.webp)

| Game | How to play |
|---|---|
| Frog Pond | Bugs land on three reeds. Flick your tongue out and back in toward a firefly (1 point) or dragonfly (3). A wasp costs a heart. |
| Meltdown | Drips run down three sides of an ice cream. Hold your tongue toward a drip until it is gone (1 point, fudge 3). A drip that lands, or a licked chilli, costs a heart. |

Rounds last 45 seconds with 3 hearts. Every 5 catches in a row raise the multiplier, up to x5. It also plays with the arrow keys or a finger, for people without a camera. Google's open GNM face model does the reading.

## Sharing a score

After a round, players can share a picture of their score with a seal that says how it was played: by tongue only, with the arrow keys, with a finger, or by hand. In a tongue round, keys and touch are switched off.

The server gives out the seal (`server/results.mjs`). It signs a ticket when the round starts, then checks that enough time really passed and that the score is possible, and gives the result its own page at `/r/<id>`. That stops edited links and pictures. It can't stop someone who rewrites the game in their own browser.

## Privacy

- All face detection runs in the player's browser. No picture, video or face data leaves the device.
- The warm-up is remembered in the browser: learnt thresholds and small mouth samples (24 × 18 values each). Players can redo it, or delete it under "About and privacy".
- The face model (33 MB) is downloaded once from Hugging Face, checked, and kept in the browser.
- The page counts anonymous visits, rounds and scores. First-time visitors see a notice first, can say no, and nothing is sent before they answer. See [Statistics](#statistics).
- A score gets a public page only when the player shares it. The page has no name and no picture of the player.

## Run it

```
git clone https://github.com/ChetanGoti/tongue-tag.git && cd tongue-tag
npm run setup      # once: downloads the face model and its runtime, about 135 MB, and checks them
npm start
```

Needs Node 22.13 or newer and Python 3. There are no packages to install.

- Games: http://127.0.0.1:8791/ (`?game=frog` or `?game=meltdown` opens one directly)
- Statistics: http://127.0.0.1:8791/stats
- `npm start -- --logs logs` also saves the tongue numbers from the warm-up and play, to improve the tracking. No pictures.

## Add a game

1. Copy `web/js/games/meltdown/` to `web/js/games/<id>/`. `rules.js` decides what happens (no page code, so it can be tested). `view.js` draws it.
2. Put the art in `web/art/<id>/` with a `manifest.json`, and a picture for the first screen in `web/art/cards/`.
3. Add an entry to `web/js/games/index.js`: title, texts, colours, font.

The first screen, best scores and collection of statistics pick it up from there. Up to three games fit side by side and can be picked with the tongue (left, straight, right); more need paging. For the statistics page, add its name and colour at the top of the script in `server/stats.html`.

## Statistics

The page sends events to its own server, not to an outside company. `server/collector.mjs` lists every event and field and drops anything else. It stores a random visitor number, the game, the score, the control method, the device type, system, browser, language, linking site and country (if the host reports it). It stores no pictures, names or IP addresses. Players can switch it off under "About and privacy", and it is off when the browser sends Do Not Track or Global Privacy Control.

A visitor is one browser on one device, so one person on a phone and a laptop counts twice. People who switched it off are not counted.

On your own computer the data is in `data/stats.db` (SQLite). For a public Node server set `STATS_KEY=<secret>` and open `/stats?key=<secret>` once; without a key the statistics page only answers on the computer it runs on.

Against floods, each address may send 20 event messages a minute (`server/secure.mjs`), and counting stops at 30,000 events a day, so score sharing always keeps room in the free database.

## Put it online

It runs on Cloudflare's free plan (Workers, static assets and a D1 database). In `wrangler.jsonc`, first change the address to your own, or remove `routes` and `workers_dev` to get a free workers.dev address. Then:

```
npx wrangler login
npx wrangler d1 create tongue-tag                                     # put the printed id in wrangler.jsonc
npx wrangler d1 execute tongue-tag --remote --file server/schema.sql
npm run deploy
npx wrangler secret put STATS_KEY                                         # any long password
```

Then open `/stats?key=<that password>` once. The statistics there refresh every 5 minutes.

Any other host works for the games if it sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`; without them the face model runs about 4 times slower. The camera needs HTTPS. Statistics need the collector (`server/`); without it the games run and count nothing.

Some countries require consent before a page stores a visitor number.

## Pictures

The game art was made with Google Gemini. To replace a piece, save a picture in `art/inbox/` under a name from `art/slots.json` and run `npm run art` (needs ImageMagick and cwebp). It removes the flat background, cuts sheets into pieces and updates the game. Replaced art moves to `art/previous/`.

## Project layout

| Folder | What is in it |
|---|---|
| `web/` | The page. `js/app.js` runs the screens, `js/games/` holds one folder per game, `js/input.js` turns tongue, keys and fingers into the same moves. |
| `server/` | `collector.mjs` stores and counts events, `stats.html` shows them. `server.mjs` runs them on Node, `worker.mjs` on Cloudflare. |
| `tools/` | Setup, and turning pictures into game art. |
| `tests/` | `npm test` checks rules, balance, statistics, server, art tool and tracking maths. `python3 -m unittest discover -s tests` checks the head data export. |
| `docs/` | [How the tongue tracking works](docs/tracking.md), with measurements and known issues. |

## Third-party files

`npm run setup` downloads these, fixed to one version and checked by SHA-256. All are Apache-2.0, by Google.

| File | From |
|---|---|
| `web/vendor/litert/` | LiteRT.js 2.6.0 (`@litertjs/core`, `@litertjs/wasm-utils`) |
| `web/model/glr_edge_xxs.tflite` | GLR v4 small landmark model, [google/glr-v4](https://huggingface.co/google/glr-v4). Players' browsers load it from there and keep it; this copy is the fallback for development. |
| `web/data/head.bin`, `head.json` | Made by `tools/export_head.py` from GNM Head v4, [google/gnm-v4](https://huggingface.co/google/gnm-v4) |

## Licence

Apache License 2.0, see `LICENSE` and `NOTICE`. The fonts are under the SIL Open Font License.
