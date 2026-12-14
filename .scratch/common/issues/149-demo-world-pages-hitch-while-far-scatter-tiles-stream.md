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

- [ ] A CPU profile of the gallery's first 15 s after ready names where the long frames go
- [ ] No frame over 50 ms from far-tile streaming on the gallery and world pages after ready (WebGPU and WebGL2), with
      the machine load noted

## Comments
- **2026-12-13** — Main-thread time per frame (every `requestAnimationFrame` callback timed, three's loop included), one
  more two-visit gallery run on 116's branch (`r3/cache-gallery-webgpu-c.json`), from ready until every impostor is
  filled. Bake visit: 236 frames, mean 43.0 ms, median 33.1, p95 98.6, max 117.7. Cache visit: 1,033 frames, mean
  21.6 ms, median 9.7, p95 107.9, max 170.8. Baking and cache loads are very different work, yet both visits show the
  same run of 50–170 ms frames, which points at the tile streaming rather than the impostors. A CPU profile (box 1)
  would settle it. 116's own per-frame cost is measured on the scatter page, which builds its tiles on workers.
