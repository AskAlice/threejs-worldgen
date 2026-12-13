# 138: Place understory and forest-floor flora on the forest pages by canopy light

**Status:** in-progress
**Blocked by:** [133 — Demo world background trees follow the cover field](133-demo-world-trees-follow-cover.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Split from [125 — Floor and understory flora](125-floor-and-understory-flora.md):
125 landed the generators, the floor material and the density rule; placing the plants waits on 133, which owns the
cover-to-density code of `example/scatter/shared/scatter-scene.ts` and `example/shared/demo-world.ts` until it lands.

What exists: `canopyLight(cover)` and `understoryDensity(cover, niche)` in threejs-biomes (`cover.ts`) give how densely
`shade` plants, `shrub`s and `edge` pioneers grow under a canopy cover (full shade layer under closed canopy, shrubs
densest at medium cover, pioneers at edges and clearings, nothing on open land). Each forest biome lists its plants in
`BiomeDef.understory` (threejs-trees species with a niche; `'sapling'` means young trees of the biome's canopy
species, `youngTree` / `TreeParams.age` < 1). Nothing places them yet.

## Acceptance

- [ ] The scatter pages (vanilla and R3F) place every `BiomeDef.understory` species with density = biome weight ×
      entry probability × `understoryDensity(cover, niche)`, reading cover through 133's shared helper (no copy)
- [ ] Saplings draw young trees (`age` < 1) of the canopy species at the point
- [ ] Ground shots show a shade layer (herbs, deadfall, stumps, fungi; bilberry in taiga) under closed canopy, shrubs
      and saplings crowding edges and clearings, and none of them on open grassland
- [ ] Gate 110 passes
- [ ] 125's "Understory density follows canopy light" box ticked with this evidence

## Comments

- **2026-12-13** — Filed from 125 (133 had not landed on `main` when 125's other parts were pushed).
- **2026-12-13** — Unblocked by 133 (resolved on main, `1f47a594`). Claimed by a delegated agent (own worktree, pushes to `main`).
