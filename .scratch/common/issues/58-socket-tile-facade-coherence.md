# 58: Socket-tile WFC demo: facade coherence, roof moiré, merged draw calls

**Status:** in-progress
**Blocked by:** none
**Found:** 2026-12-06, coordinator review of ticket 43b (`renders/43b/contact-sheet.png`, crop `renders/review/43b-socket-courtyard.png` in the coordinator scratchpad)
**Files:** `packages/wave-function-collapse/src/core/**`, `src/three/**`, `example/wave-function-collapse/{vanilla/wfc.ts,react/wfc-r3f.tsx}`; roof moiré is fixed on the tile side in 43a round 2

## Problem

The socket-tile path (ticket 41 tiles, `WaveFunctionCollapseSolver` + `InstancedSynthesisView`) has none of ticket 50's facade coherence:
- Wall material changes per tile: one facade stacks stone, brick and white clapboard bands.
- Blank windowless bands sit between windowed floors; window types and positions don't align floor to floor.
- Flat roof membrane texture shows tight concentric stripes (moiré) at demo distance.
- `InstancedSynthesisView` still makes one draw call per (tile, material): 253 calls for 64 GLBs. The volume path now merges per material (ticket 43b).

## Acceptance

- [ ] One wall material per building (or per facade plane), chosen per building; floor bands only where a real string course/plinth tile is placed
- [ ] Window style and column positions consistent per floor and stacked vertically (port ticket 50's approach to the socket solver)
- [ ] Per-building palette: pick one `KHR_materials_variants` variant (`default`, `brownstone`, `limestone`, `industrial`) per building in both the volume and socket demos, deterministic per seed
- [ ] Draw calls scale with material count (merged per material per chunk), picking still works
- [ ] 10-seed contact sheet of the socket demo passes coordinator review; package tests, tsc, biome pass

## Comments
