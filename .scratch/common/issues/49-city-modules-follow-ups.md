# 49: City modules follow-ups from the ticket 33 review

**What to build:** Fix the realism nits the coordinator saw in the ticket 33 renders. Same GLB constraint as ticket
28's children: only changes a glTF/GLB export retains; no renderer, sky, lighting, layout or camera work.

**Files:** `scripts/blender/building_types.py` (items 1–3); `scripts/blender/toon_kit.py` `CELL_SIZES` (item 4)

**Blocked by:** None (can start immediately). Item 4 touches a shared file: run it only while no other agent edits
`toon_kit.py`.

**Status:** ready-for-agent

## Acceptance

- [ ] Cinema parapet: no castle-style merlons; use an Art Deco stepped or fluted parapet with coping
- [ ] Town Hall and other ground and upper windows don't read as black holes: visible glazing reflections, frames
      and interior or blind backing (ticket 31's approach)
- [ ] Apartments at about 610k triangles: cut it (instanced railings and fire-escape parts, fewer segments) to a sane
      budget without visible loss (target ≤ 200k)
- [ ] `toon_kit.CELL_SIZES["Fire Station"]` matches the new 4.2 m floor height
- [ ] Before/after renders via `render_assets.py --only city-`, and a GLB round trip

## Comments

- 2026-12-06: Filed from the coordinator's review of ticket 33 (sheets in `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/33/`). The rooftop satellite dishes on
  the Diner and Cinema come from `city_street.build_clutter()` (ticket 37's area), not from this file.
