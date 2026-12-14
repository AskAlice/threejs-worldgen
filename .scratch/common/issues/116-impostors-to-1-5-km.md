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
