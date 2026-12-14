# 116: Impostors to 1.5 km (T2)

**Status:** in-progress
**Blocked by:** [114 — Far mesh and crossfade (T1)](114-far-mesh-and-crossfade.md), [115 — Scatter tile pyramid and slabs](115-scatter-tile-pyramid-and-slabs.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Bake octahedral impostors per species and variant, lazily on first use, and cache them in IndexedDB. Draw T2 out to 1.5 km (1 km on WebGL2). The ground under dense stands is darker.

## Acceptance

- [ ] Impostors are baked on first need and come from cache on reload
- [ ] T1→T2 crossfade with no pop
- [ ] Lighting on impostors matches the meshes at the hand-off distance
- [ ] Ground under stands is darker
- [ ] Gate 110 passes on both backends

## Comments

- **2026-12-13** — 114 and 115 are done, so this is unblocked, but the coordinator is holding it until
  [137](137-far-flora-impostors-read-fuller-than-their-meshes.md) lands: both change `packages/scatter/src/impostor.ts`
  and the impostor bake, and 137's findings (atlas size, crown thinning) feed this ticket.
- **2026-12-13** — 137 is done (`d9dbed47`, trees leaf material only; `impostor.ts` untouched). Its last comment lists
  what this ticket should carry forward: bake leaves with `cutout: true`, store coverage rather than a binary cutout if
  the atlas is supersampled and read it without three's alpha-to-coverage ramp, the remaining smoother / paler look at
  the hand-off (bake `scatterParams`, impostor SSS, no self-shadow) and the 32 px-per-view atlas.
- **2026-12-13** — Released from the hold (137 done). Claimed by the forest coordinator; a delegated agent is on it.
- **2026-12-13** — Design and first measurements (delegated agent). Shots and probe output:
  `~/.cache/threejs-worldgen-coord/shots/forest-116/` (`r1/` first pass, `r1-base/` the same pages on main before
  this ticket, `r2/` after the fixes below).
  - **Lazy bake and cache** (`packages/scatter/src/impostor-cache.ts`). `createLazyImpostor` returns the impostor's
    geometry and material at once; its views are filled the first time a scatter draws it (`onRenderUpdate`), one
    impostor at a time per renderer. A hit in the IndexedDB cache (`indexedDBImpostorCache`, keyed by
    `IMPOSTOR_BAKE_VERSION`, backend, impostor options and the caller's key) writes the stored texels back in strips of
    at most 128 KB per frame; a miss bakes (`build()` → views → readback → `put`). `impostorStats` counts bakes, cache
    loads, their ms and the largest upload per frame. Trees key on `TREES_BAKE_VERSION`, the bake materials' source
    and a geometry fingerprint.
  - **Tiers.** `impostorReach`: 1.5 km on WebGPU, 1 km on WebGL2. The far mesh (T1) crossfades into the impostor over
    `impostorCrossfade` (20 m × size scale) instead of switching.
  - **Found and fixed here.**
    - Alpha-to-coverage materials wrote their coverage into the canvas alpha (three draws them unblended), so the
      page showed through: dark dotted crown outlines on WebGPU, light halos on WebGL2 (a magenta page background
      turned them magenta). `enableAlphaToCoverage` (threejs-scatter) keeps the target's alpha; impostors and leaves
      use it. Grass has the same setup: [grass 30](../../grass/no-milestone/issues/30-alpha-to-coverage-blades-write-coverage-into-the-canvas-alpha.md).
    - A species' first bake uploaded its 512 px leaf textures (3 × 1 MB) in one frame: six frames of 3,079 KB on the
      scatter page, three of 3,099 KB on the gallery. Bake materials now sample a 64 px box-filtered copy (mip 3; the
      128 px views sample mip 5–7): 48 KB.
    - Impostors bake from the far mesh they take over from, not the full mesh (coverage at the hand-off: T1 0.77
      unshadowed vs impostor 0.92 when baked from the full mesh).
  - **Ground under stands.** Through 113's `canopy.floor` (one place): default 0.82 → 0.5, the shadowed/lit ground
    luma ratio measured under the near shadow map (0.498, WebGPU). At 0.82 the floor/no-floor pair changed 8 % of
    pixels at 500 m with a median ratio of 0.971.
  - **Commits so far:** `refactor(scatter)` split bake, `feat(scatter,trees)` lazy cache + crossfade, `feat(demo)`
    reach 1.5 km, `fix(scatter,trees)` A2C alpha + 64 px bake leaves + far-mesh source, `feat(biomes)` canopy floor.
- **2026-12-13** — Round 2 numbers, after the fixes above (`r2/`; 1280×720 headless Chrome, NVIDIA, one Chrome at a
  time under the GPU lock, load 16–26 on 48 cores). Probe: `~/.cache/threejs-worldgen-coord/forest-116-probe.mjs`.
  - **Cache.** Two visits in one profile; visit 2 fills every impostor from IndexedDB (no bakes). The impostor-only shots
    of the two visits are identical (max pixel difference 0), so cached texels are the baked texels.

    | page | visit | impostors | summed ms | done after ready | frames > 256 KB | max upload/frame |
    |---|---|---|---|---|---|---|
    | scatter WebGPU | 1 bake | 14 | 10,740 | 8.0 s | 0 (r1: 6 × 3,079 KB) | 88 KB |
    | scatter WebGPU | 2 cache | 14 | 6,027 | 4.2 s | 0 | 214 KB |
    | scatter WebGL2 | 1 bake | 9 | 1,518 | 4.3 s | 47 (mesh-tier leaf sets, trees 08) | 6,442 KB |
    | scatter WebGL2 | 2 cache | 9 | 2,218 | 3.0 s | 49 (same) | 7,030 KB |
    | gallery WebGPU | 1 bake | 15 | 21,296 | 10.0 s | 0 | 175 KB |
    | gallery WebGPU | 2 cache | 15 | 36,815 | 25.7 s | 3 (303 KB) | 303 KB |

    A cache strip is 128 KB/frame. A 1024² impostor (the trees' default: 8 × 8 views) is 8 MB of raw views, i.e. 64
    frames, so on the gallery the cache visit finishes later than baking (16 s floor for 15 impostors at 60 fps). On the
    scatter page (512², 2 MB) the cache is twice as fast. The WebGL2 frames over 256 KB are not impostors: the mesh
    tiers' 512 px leaf sets (3 MB each on first use; [trees 08](../../trees/no-milestone/issues/08-leaf-texture-set-uploads-3-mb-in-one-frame.md))
    and ~266 KB page uploads that main has too.
  - **Alpha.** Share of pixels where a magenta page background shows through the canvas: WebGPU 0 (it was 0 before,
    but crowns had dark dotted outlines), WebGL2 1.34 % → 0.001 %.
  - **Hand-off** (scatter, sun 28°, camera above the stand, instances 100–140 m only, drawn as far mesh or impostor):

    | backend | far mesh | far mesh, no shadow | impostor | impostor / far mesh |
    |---|---|---|---|---|
    | WebGPU coverage | 0.746 | 0.735 | 0.917 | |
    | WebGPU luma | 49.1 | 55.4 | 59.6 | 1.213 |
    | WebGL2 coverage | 0.728 | 0.715 | 0.901 | |
    | WebGL2 luma | 54.2 | 60.1 | 64.2 | 1.185 |

    Where both draw, impostor luma / unshadowed far-mesh luma is 1.037, so the gap is self-shadow: the far mesh's inner
    leaves sit in its own shadow, a quad cannot. Scaling the impostors' received sun by k and fitting k on dense 8 × 8
    blocks gives 0.48 (WebGPU, ≈0.50 per pixel) and 0.45 (WebGL2, ≈0.48 per pixel). Shipped: 0.47 (next comment).
    Impostors also cover ~20 % more of the band: the three blended views vote a texel in where one view of the mesh has
    a gap. Open item below.
  - **Pop sweep** (far-mesh end distance scaled 1.3 → 0.7 in 60 steps, fixed camera, wind frozen; mean and largest
    per-step change): WebGPU with crossfade 0.31 / pop pixels 0.17 %, hard switch 0.51 / 0.065 %, WebGL2 crossfade
    0.093 / 0. No step stands out.
  - **Ground under stands** (`canopy.floor` 0.5 vs off, same view): 500 m view 10.3 % of pixels change, median ratio
    0.939 (p5 0.83), all on ground under the stands (`r2/floor-500m-pair.png`, `r2/floor-500m-diff-x8.png`); treetop
    view 4.35 %, 0.950. At 0.82 (r1) it was 4.8 % and 0.960.
  - **fps** (5 s, 60 Hz vsync; before = main before this ticket, `r1-base/`):

    | page | fps before → after | instances before → after | max frame after |
    |---|---|---|---|
    | scatter | 60 → 60 | 623 → 22,023 | 16.8 ms |
    | scatter-r3f | 60 → 60 | 580 → 21,554 | 16.8 ms |
    | world | 60 → 60 | 4,678 → 27,693 | 16.8 ms |
    | world-r3f | 60 → 60 | 4,678 → 27,693 | 16.8 ms |
    | gallery | 60 → 60 | 2,109 → 35,604 | 16.8 ms |
    | gallery-r3f | 57.2 → 60 | 2,109 → 35,604 | 16.8 ms |
    | scatter WebGL2 | 60 → 60 | 623 → 11,109 | 16.8 ms |
    | gallery WebGL2 | 58.2 → 60 | 2,109 → 17,044 | 16.8 ms |

    The world pages' ~880 KB uploads every other frame are on main as well (877 / 821 KB before).
