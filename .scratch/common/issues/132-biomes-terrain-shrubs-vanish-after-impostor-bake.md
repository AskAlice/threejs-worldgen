# 132: Biomes terrain shrubs vanish once the far-flora impostors are baked

**Status:** in-progress
**Blocked by:** None (can start immediately)

Found while comparing reference shots for [common 111](111-shared-world-worker-pool.md) (WebGPU, headless Chrome,
RTX 3070, main `1504534e`). On `biomes/vanilla/terrain.html?clean` and `biomes/react/terrain-r3f.html?clean` the
default view (rocky desert, camera 175 m from focus) places 2785 flora instances in 105 tiles, and they draw as meshes
until `bakeVegetationImpostors` (threejs-trees, run from `afterFirstFrame` in `example/biomes/shared/terrain-scene.ts`)
finishes and `floraScatter.set({ layers })` swaps the impostor levels in. After that swap every shrub in view, including
ones 20 m from the camera, stops drawing; the scatter still reports the same tiles, instances and meshes. With
`&impostors=0` the shrubs stay. Whether a given shot shows shrubs depends only on whether the idle-time bake ran
before the capture, so the same page differs between runs.

It may share a cause with [131](131-webgpu-demo-world-pages-draw-nothing-multisampled-depth-binding.md) (the bake
renders into its own targets on the same renderer).

## Acceptance

- [ ] After the impostor bake, shrubs near the camera still draw as meshes and far ones draw as impostors
- [ ] `biomes/vanilla/terrain.html?clean` shows the same shrubs with and without `&impostors=0` once settled
- [ ] Shots of that view no longer depend on when the bake finished

## Comments

- **2026-12-13** — Filed from common 111. Shots: `noimp-*` (impostors off, shrubs present) and `long-*` (15 s
  settle, shrubs gone once baked) under the coordinator's `shots/forest-111/` directory.

- **2026-12-13** — Claimed by a delegated agent from the forest coordinator (own worktree, pushes to `main`).
