# 88: Replace the noise rivers with routed rivers

**Status:** needs-triage

**Blocked by:** None. Best started after the creek-tiles routing from the forest map ships (common 69 / 72).

Today's rivers are a single noise field (`packages/biomes/src/world.ts`). The creek research (common 69,
`.scratch/common/research/creeks.md`) measured that 91% of noise-river channel cells drain less than 0.04 km², and
that their water surface has pits (207 of 29,478 water cells have no lower wet neighbour). They do not sit where water
collects. Common 72 kept them for the forest map, with a monotone surface where creeks join, and ruled their replacement
out of that map's scope.

The idea: rivers become the coarse levels of the same flow routing that makes creeks ("big creeks"), so creeks, rivers,
valleys and lakes share one drainage, on infinite and planet worlds.

- [ ] Decide the approach (coarse routing levels, river widths and valley carving, lakes, planet cube-face seams)
- [ ] Rivers follow drainage: every river cell drains at least the river threshold area, and the surface falls downstream
- [ ] Roads, bridges, water rendering and the settlement network still work with the new rivers

## Comments

- **2026-12-08** — Filed by the coordinator when common 72 ruled river replacement out of the forest map's scope.
