# 05: Fauna `?world` drops from 60 to ~45 fps on WebGPU after the denser ambient grass (grass #03)

**Status:** ready-for-agent

**Blocked by:** None (can start immediately).

Grass #03 raised the mid-distance ambient grass densities (0.42 at 20 m, 0.16 at 50 m, 0.05 at 110 m) so land reads as
grass past the blades. In `fauna/vanilla/fauna.html?world` the ambient grass instance count roughly doubled
(about 61k to 130k), and WebGPU fps fell from 60 to about 45.4 (`?world&webgl` measured 59.9). Every other demo held
its fps. The forest map's floor is 60 fps WebGPU / 30 fps WebGL2 on the reference GPU.

- [ ] `fauna.html?world` back to ≥ 58 fps WebGPU (median of 3 side-by-side runs against HEAD, quiet GPU), WebGL2 ≥ 30
- [x] The land still reads as grass past the blades (compare against `shots/p6-grass/ba-others.jpg`): fix the cost, not by
  reverting #03's look (e.g. per-demo instance budget, cheaper far ambient LOD, or turf carrying more of the far band)
- [x] No fps regression in water, city, scatter, vehicles, grass demos

## Comments

- **2026-12-08** — Filed by the coordinator from the grass #03 report (merge ab5034f). The agent measured on a shared GPU;
  only side-by-side runs are meaningful.
- **2026-12-08** — Cause: fauna was the only ambient-grass world demo with `maxDistance: 175`. The shared demo world
  uses 110, which is also the last ambient LOD distance. #03 raised the density past that LOD from 0.02 to 0.05, so the
  110–175 m ring, which is about a third of the area, grew 2.5×.
  Fix (`example/fauna/shared/fauna-scene.ts`): fauna's grass `maxDistance` goes from 175 to 110. This is a per-demo
  instance budget, and the biome turf carries the far band. The package LODs and #03's look are untouched, and no shared
  code changed: `fauna-scene.ts` is imported only by the fauna pages. That is why box 3 holds by construction.
  - Fauna #03 (filed, fixed here): before this, the fauna page silently ran WebGL2 in headless runs, so earlier
    "WebGPU" numbers were probably WebGL2. It now goes through `detectWebGPU` and exposes `renderer`, and the harness
    reports `WebGPUBackend`.
  - Deterministic cost, measured in-page with the same camera: 180 tiles and 94.2k blades become 82 tiles and 43.0k
    blades. The old LODs gave 36k. `renderer.render()` CPU p50 per frame, which includes grass's scene-hook update, over
    3 interleaved rounds of 150 frames: HEAD 4.3 / 4.2 / 6.6 ms, fix 3.3 / 4.0 / 3.4 ms, no grass 3.5 / 3.4 / 3.3 ms. The
    fix removes about all of grass's CPU overhead. GPU timestamp p10 is about 14 ms for HEAD, fix and no grass alike, so
    grass GPU cost is below the noise floor.
  - fps, all on a saturated GPU: other agents held GPU 0 at 60–100% throughout (`nvidia-smi`). Interleaved in-page
    medians: HEAD 16.0 / 28.0 / 15.4 vs fix 23.3 / 29.4 / 28.1, and no grass was no faster than HEAD, so these are
    noise-bound. Harness, 3 alternating page loads per side on WebGPU: HEAD 0.3 / 38.5 / 24.4, fix 59.1 / 16.2 / 20.6.
    The fix's quiet-moment run hit 59.1 fps with p95 16.8 ms. WebGL2 fix runs that rendered came in at 20.6 fps,
    contended. WebGL runs intermittently failed with `Shader Error … VALIDATE_STATUS false` / `WebGL Device Lost`, on
    HEAD and fix alike, from GPU stress.
  - Look: `shots/p11-grass-perf/ba-fauna-world.jpg` shows HEAD and the fix side by side, and they are indistinguishable.
    The land past the blades is olive turf in both, as in `p6-grass/ba-others.jpg`.
  - Box 1 is left open. "≥ 58 fps WebGPU on a quiet GPU, WebGL2 ≥ 30" could not be confirmed, because the GPU was never
    quiet during this session. Remaining work: re-run
    `demo-shot.mjs --targets "fauna/vanilla/fauna.html?world"` (and `?world&webgl`), 3 runs each, when the GPU is idle.
