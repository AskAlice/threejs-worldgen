# 54: Ashlar stone material shows masonry at two scales

**Status:** in-progress
**Blocked by:** none
**Found:** 2026-12-06, coordinator review of ticket 52 (`renders/52/glb/dark-frame-window-test.png` in the coordinator scratchpad)

## Problem

The pale stone wall material used around the window test (and likely the Town Hall / Fire Station stone trim) shows a small-brick texture inside large modelled or painted block joints, so masonry reads at two scales. Ticket 43 found the same fault on the corner-configuration rusticated base. Find which `toon_kit` material(s) do this and use one block scale: a dressed-stone texture at block size, or drop the large joints.

## Acceptance

- [ ] Each stone material reads at a single, real-world masonry scale (blocks ~0.3–0.6 m tall for ashlar)
- [ ] Before/after renders of every building type that uses it; GLB round trip keeps the look
- [ ] `world.py --seed 3 --check` still ok

## Comments
- 2026-12-06 (from 43a): root cause in `scripts/blender/bake.py`: `ARCHETYPE_TO_CC0["ashlar"]` maps to `castle_brick_02_white` (small bricks) while `_procedural_overlay` draws large ashlar joints over it. Map ashlar to a dressed-stone texture (43a used `concrete_panel` locally).
