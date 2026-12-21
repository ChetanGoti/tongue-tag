# How the tongue tracking works

| Part | File | What it does |
|---|---|---|
| Warm-up | `web/js/warmup.js`, `features.js` | Learns the player's mouth from six short poses, and picks the better of two ways to read it. `memory.js` keeps the result in the browser for the next visit. |
| Camera | `web/js/face.js`, `tracker-worker.js` | Runs the tracker in a worker, so the game keeps drawing at full speed while a camera picture is read. |
| Tracker | `web/js/tracker.js`, `roi.js` | Port of GNM's crop logic: square box, +20 %, 448 × 448, black padding; whole-frame start refined 3 times, then the previous frame's box. LiteRT.js on the CPU (XNNPack, threads). |
| Head | `web/js/head.js` (`Head`) | Mean head + 24 identity and 152 expression components (24 per eye region, 72 lower face, all 32 tongue), int16 in `head.bin` (6.9 MB). |
| Fitter | `web/js/head.js` (`Fitter`) | Each frame: pose (weighted affine fit, made a scaled rotation) and ridge least squares for the expression. The Gram matrices are precomputed, so a frame costs one 152 × 152 Cholesky. Perspective is handled POSIT-style: each point is moved to where a weak-perspective camera would see it, from its current depth (focal length = longer image side, as Google's fitter assumes). Face shape is solved over the first 45 frames, then frozen. |
| Tongue signal | `Head.tongueSignals` | How far the tongue reaches past the lower lip along forward-and-down (from one camera a tongue sticking forward and one hanging down look alike), and its side. |
| Head window | `render.js` | WebGL2 head (terracotta, mirrored). No libraries. |

## Measured (2026-12-20, MacBook Apple M4, Chrome 159 headless)

| What | Result | How |
|---|---|---|
| Points vs Google's Python, same image | mean 2.2 px (neutral photo) and 3.9 px (tongue out) on a 265 px face; tongue points 1.1 and 1.9 px | same photos through both |
| Face model, CPU 8 threads | 36 ms a frame (148 ms without threads) | average over repeated runs |
| Fitter + mesh + draw | 5 ms + 2 ms | average over the clip |
| Tongue out on Google's sample clip | on for exactly the tongue-out frames (33–49 of 60, both loops), no false triggers; rest level −7.5 to −8.5 mm, out up to +12 mm | the clip as a fake camera |

With the tracker in a worker (2026-12-21, same Mac, sample clip as a 20 fps fake camera): the game drew 60 frames a second while 19 to 20 camera pictures a second were read.

Not tested yet with the two new games: a real player's tongue to the left and right (the sample clip has none), real phones, Safari and Firefox, poor light, glasses, beards.

## Known issues

- LiteRT.js 2.6.0's WebGPU path returns wrong points for this model (fp16 and fp32 alike), so the page uses the CPU. Worth re-testing with the next LiteRT.js.
- The face shape is fitted from 2D points with a simple camera, so the 3D head looks like a generic clay head more than the player.
- Without cross-origin isolation (headers above) it runs at about 7 fps.
- Difficulty is tuned with a simulated player, not with real tongues yet.
