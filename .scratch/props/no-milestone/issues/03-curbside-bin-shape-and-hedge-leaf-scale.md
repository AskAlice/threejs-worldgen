# 03: Curbside bin shape and hedge leaf scale

**What to build:** Fix two photoreal misses from the props 02 review.
- **Curbside bin:** it reads as a toy. Make it a real wheeled cart: the body tapers to a narrower base, has rounded vertical corners and molded (not boxy) ribs, the lid is thin and sits flush with a small overhang, and the colour is a muted, slightly faded HDPE blue or green, not saturated primary blue.
- **Hedge block and garden bed foliage:** leaf cards show oak-like leaves about 10 cm long. A trimmed hedge should read as dense fine privet or boxwood leaves (2–4 cm) with a clipped flat face. Scale the leaf texture or cards down, and pack them denser.

**GLB constraint:** only changes a glTF/GLB export keeps (geometry, normals, UVs, vertex colours, glTF PBR textures, KHR extensions). No render, lighting or camera changes.

**Files:** `packages/props/src/*`, `scripts/blender/export_ts_assets.ts` and `scripts/blender/ts_assets.py` (prop materials only)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Acceptance

- [ ] Bin silhouette tapers, has rounded corners and a thin flush lid, in muted HDPE colour; close-up passes the photo bar
- [ ] Hedge and garden-bed leaves read at 2–4 cm scale; the hedge has a clipped face, not loose oak sprigs
- [ ] Before/after `render_assets.py --only` renders and a GLB round trip
- [ ] Each prop GLB stays at or under 1 MB; props tests pass

## Comments

- 2026-12-06: Filed from the coordinator's review of props 02. Sheets: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/props02/after/sheet-after-2.png`, `sheet-after-closeups.png`.
