# 133: Demo world background trees follow the cover field

**Status:** in-progress
**Blocked by:** None (can start immediately)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Found while doing [112 — Cover field v1](112-cover-field-v1.md).

The scatter sandboxes draw their trees from the cover field since 112: `world.coverAt` read through a `CoverLattice` on
the page's worker pool, split between species by each biome's scatter mix (`createCoverReader`, `canopyMix` and
`createVegDensity` in `example/scatter/shared/scatter-scene.ts`). The background vegetation of `createDemoWorld`
(`DEFAULT_BG_SPECIES` and its `density` in `example/shared/demo-world.ts`), which world.html and most other demo pages
show, still places tall trees by biome scatter probability. On those pages, hills are not forested and grassland is
not bare the way the scatter pages show it.

## Acceptance

- [ ] `createDemoWorld`'s tall trees follow `coverAt` (through a cover lattice on `worldWorkers()`, no main-thread
      lattice builds); shrubs, understory and aquatic plants keep their biome rules
- [ ] The scatter pages and the demo world share one cover-to-density helper instead of two copies
- [ ] Shots of world.html (vanilla and R3F) show forested hills and bare grassland
- [ ] Gate 110 passes

## Comments

- **2026-12-13** — Claimed by a delegated agent (own worktree, pushes to `main`).
- **2026-12-13** — Heads-up from [123](123-corridors-and-land-use.md) (done): `13a81448` added a stopgap in
  `example/shared/demo-world.ts` that thins the background trees on farmland to its cover (pasture 4 %, orchards
  40 %). Once these trees follow `coverAt`, drop that thinning (cover already carries land use), keep the `clears(x, z,
  tall)` corridor mask for exact edges, and drop the land-use request in `follow()` once this ticket's own lattice
  requests the areas. Details in 123's comments.
