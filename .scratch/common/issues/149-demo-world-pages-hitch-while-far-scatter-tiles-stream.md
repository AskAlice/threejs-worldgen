# 149: Demo-world pages hitch for ~14 s after ready while far scatter tiles stream on the main thread

**Status:** needs-triage
**Blocked by:** None (can start immediately)

Parent: [common 106](106-every-demo-above-30-fps.md). Found by [common 116](116-impostors-to-1-5-km.md).
Since 116 the flora scatter on the `createDemoWorld` pages (gallery, world, their R3F pages) reaches 1.5 km
(1 km on WebGL2) instead of 360 m. For the first ~14 s after the page is ready, while the extra tiles stream in, the gallery
gets about 8 frames a second over 50 ms (66–183 ms). Steady state is unaffected (60 fps, max frame 16.8 ms).

Gallery `?seed=7`, WebGPU, 1280×720 headless, frames from page ready (`~/.cache/threejs-worldgen-coord/shots/forest-116/r3/`):

| run | tiles | instances | frames over 50 ms | over how long |
|---|---|---|---|---|
| impostors on (1.5 km), visit 1 (bakes) | 399 | 35,604 | 98 | 0.4–13.2 s |
| impostors on, visit 2 (cache fills) | 399 | 35,604 | 119 | 0.3–14.9 s |
| `?impostors=0` (360 m), visits 1 and 2 | 163 | 2,109 | 0 and 2 | – |

The long frames come at the same rate whether the impostors are baking or filling from the cache, and stop once the tiles
are in. The scatter page (also 1.5 km, 510 tiles, 22,023 instances) has none.

Likely cause: the demo world passes a `density` function (`createDemoWorld`'s canopy density, which calls
`world.sample` per candidate), so `Scatter` cannot hand tiles to its workers (`jobTerrain` is null) and generates them on
the main thread. The scatter page uses density rules and builds on workers. `Scatter.stepWarmup` checks its build budget
(3 ms on these pages) only after a whole tile, and far pyramid levels have 4× wider tiles per level. Not profiled yet:
`refresh` running on every frame a tile lands may add to it.

## Acceptance

- [x] A CPU profile of the gallery's first 15 s after ready names where the long frames go
- [ ] No frame over 50 ms from far-tile streaming on the gallery and world pages after ready (WebGPU and WebGL2), with
      the machine load noted

## Comments
- **2026-12-13** — Main-thread time per frame (every `requestAnimationFrame` callback timed, three's loop included), one
  more two-visit gallery run on 116's branch (`r3/cache-gallery-webgpu-c.json`), from ready until every impostor is
  filled. Bake visit: 236 frames, mean 43.0 ms, median 33.1, p95 98.6, max 117.7. Cache visit: 1,033 frames, mean
  21.6 ms, median 9.7, p95 107.9, max 170.8. Baking and cache loads are very different work, yet both visits show the
  same run of 50–170 ms frames, which points at the tile streaming rather than the impostors. A CPU profile (box 1)
  would settle it. 116's own per-frame cost is measured on the scatter page, which builds its tiles on workers.
- **2026-12-14** — Profiled and partly fixed on 116's branch (shots and probe output in
  `~/.cache/threejs-worldgen-coord/shots/forest-116/r5/` to `r10/`). WebGPU gallery `?seed=7`, overview view, CPU
  profile of 4 s starting 5 s after ready, sampled every 200 µs, load 24–28 on 48 cores.
  - **Where the long frames go (box 1).** In `r5`, before any fix, the page drew 56 frames in 4 s, with 71.6 ms of
    main-thread time per frame (main on the same view: 239 frames, 9.22 ms). The scene hook (`subscribeScene`'s
    wrapper, `src/scene.ts:20`) took 798 ms of every second. That time went to the demo world's density function,
    called once per candidate point. Self time in ms/s:

    | function | ms/s |
    |---|---|
    | `noise3` | 303 |
    | `cellular` | 69 |
    | `hash4` | 47 |
    | `weighBiomes` | 46 |
    | `gradientNoise` | 42 |
    | `poissonDisk` | 40 |
    | `fbm` | 39 |

    Four causes stacked up:
    1. `Scatter.stepWarmup` placed a whole tile before it checked its 3 ms budget.
    2. Placement took the exact terrain height (`world.sample`) for every candidate, before the density could rule
       the candidate out.
    3. `subscribeScene` runs on `scene.onBeforeRender`, and every shadow map renders the scene. So `Scatter.update`,
       and with it the warmup budget, ran once more for each shadow pass.
       [common 157](157-scene-hooked-packages-update-on-every-shadow-pass.md) lists the other packages hooked this way.
    4. 116 had given the 1.5 km reach to the small flora as well as the trees.
  - **Fixes** (all on `t3/forest-impostor-rendering`):
    - `fix(scatter)` `34ae8cce`: tiles are placed a budget at a time. `tilePlacer` stops at the deadline between two
      points and resumes on the next frame, and its output equals whole-tile placement (unit test). The streaming
      distance now counts the camera's height above the tile.
    - `perf(scatter)` `146f93c7` and `d3c4a0f9`: densities come first, and the exact terrain sample is taken only for
      points some layer could keep. Smooth cells use the lattice height, as before. The output is unchanged in 36
      compared tiles, and worker tiles on the scatter page take 45–47 ms each, as they did before.
    - `fix(scatter)` `ea0e25ee`: the scene hook updates the scatter once a frame, on its own camera's render. A
      shadow pass updates it only when no render has done so for 100 ms (unit test).
    - `fix(demo)` `9067388d`: only trees reach 1.5 km. The small flora keeps the distances it had before 116.
  - **Result on the same view and window:**

    | run | commit | frames in 4 s | main ms/frame | scatter warmup ms/s |
    |---|---|---|---|---|
    | r5 | before | 56 | 71.6 | (whole tiles) |
    | r6 | `34ae8cce` | 237 | 15.9 | 495 |
    | r7 | `d3c4a0f9` | | 15.4 | 467 (half of it in the shadow pass) |
    | r9 | `ea0e25ee` | 240 | 11.8 | 250 (main pass only) |

    At r9 the scatter was still streaming at 5 s (406 tiles, 14,792 instances). `now` shows 26 ms/s of self time,
    which is the per-point deadline check. Cheaper checks are an option if it still shows up once the flora fix is
    measured.
  - **Frames over 50 ms after ready** (r7, `d3c4a0f9`, before the hook and flora fixes, load 19–25; the probe logs
    from ready until every impostor is filled):

    | page | visit 1 (bake) | visit 2 (cache) | notes |
    |---|---|---|---|
    | world WebGPU | 7 | 8 | All in the first 2.2 s, 67–333 ms, with main-thread time equal to the frame time: one long task each, not 3 ms steps |
    | world WebGL2 | 12 | 0 | Main thread ≤ 21 ms: these frames wait on the GPU, not the main thread |
    | gallery WebGL2 | 4 | 3 | ≤ 117 ms, main thread ≤ 33 ms |
    | gallery WebGPU | – | – | Renderer crashed ([common 150](150-gallery-renderer-crashes-intermittently-in-headless-chrome.md)) |

    Before these fixes (r3), the gallery on WebGPU had 98 and 119 such frames over ~14 s. Box 2 stays open. The world
    page's 300 ms WebGPU tasks in its first 2 s still need a name, and the hook and flora fixes still need measuring at
    normal load. A run at load 65–128 (r10) is discarded. The next run profiles the first 3 s after ready.
