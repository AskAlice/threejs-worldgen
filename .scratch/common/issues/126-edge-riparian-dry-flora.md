# 126: Edge, riparian and dry flora

**Status:** in-progress
**Blocked by:** [125 — Floor and understory flora](125-floor-and-understory-flora.md), [120 — Creek tiles](120-creek-tiles.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Add the edge, clearing, riparian and dry/high generators. Place the 7 species that are currently not placed anywhere.

## Acceptance

- [ ] Every generator in the spec's flora list is placed somewhere
- [ ] Forest edges and clearings have a distinct edge band
- [ ] Riparian species line creeks; dry/high species sit near the treeline and in arid biomes
- [ ] Gate 110 passes

## Comments

- **2026-12-13** — From 125: `understoryDensity(cover, 'edge')` (threejs-biomes) is densest at stand edges and in
  clearings (cover ~0.1–0.5) and near zero under closed canopy and on open land; edge flora can join a biome's
  `BiomeDef.understory` with niche `edge`. Placement on the pages is [138](138-place-understory-by-canopy-light.md).
- **2026-12-13** — Claimed by a delegated agent (own worktree, pushes to `main`).
