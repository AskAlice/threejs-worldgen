# 03: Edge-on leaf-card slivers, cypress silhouette and sparse oak crown edge

**What to build:** Fix three photoreal misses from the review of the trees 01 Blender integration:
- **Edge-on cards:** in close-ups, leaf cards seen edge-on show as thin green slivers or needles. Fix it with cross-quads (two crossed planes), with cards curved or cupped along their length, or with orientation biased toward the light or outward normal so few are edge-on. Keep it GLB-safe: geometry and normals only, no shader tricks.
- **Cypress:** the outline reads as stacked green blobs with sawtooth edges. It should be a soft, continuous columnar mass with fine fronds breaking the edge.
- **Oak crown edge:** the crown breaks up into sparse floating spray clumps at its edge. It needs denser outer foliage tied to visible twigs.

**GLB constraint:** only changes a glTF/GLB export keeps (geometry, normals, UVs, vertex colours, texture images, glTF PBR and KHR extensions).

**Files:** `packages/trees/**`, plus the tree sections of `scripts/blender/export_ts_assets.ts` and `scripts/blender/ts_assets.py`

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Acceptance

- [ ] An oak crown close-up shows no needle-like edge-on slivers
- [ ] The cypress outline is continuous and soft at 20 m and at 5 m
- [ ] The oak crown edge has no floating clumps; sprays attach to twigs
- [ ] `render_assets.py --only tree` before/after renders and a GLB round trip; each tree GLB is at most 2 MB; package tests pass

## Comments

- 2026-12-06: Filed from the coordinator's review of trees 01. Images: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/trees01/after/_sheet_after.png` and `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/trees01/after/closeup-oak-leaves.png`.
