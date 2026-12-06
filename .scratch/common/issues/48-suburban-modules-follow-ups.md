# 48: Suburban modules follow-ups from the ticket 34 review

**What to build:** Fix the realism nits the coordinator saw in the ticket 34 renders, plus two bugs the agent
reported in shared files. Same GLB constraint as ticket 28's children: only changes a glTF/GLB export retains; no
renderer, sky, lighting, layout or camera work.

**Files:** `scripts/blender/suburban_types.py` (items 1–3); `scripts/blender/gd_building.py` (item 4);
`scripts/blender/toon_kit.py` (item 5).

**Blocked by:** None (can start immediately). Items 4 and 5 touch shared files: run them only while no other agent
edits `gd_building.py` or `toon_kit.py`.

**Status:** ready-for-agent

## Acceptance

- [ ] Supermarket sign: individual dimensional channel letters (returns, faces, raceway) on the fascia, not a green
      panel with a cork-like frame that reads as a chalkboard
- [ ] Cape Cod walls read as weathered cedar shingles (staggered courses with visible butts and shadow lines), not
      painted block
- [ ] RV Park Office logs read as round logs (curved profile, checking and colour variation per log); shutters don't
      sit between log courses
- [ ] `gd_building.make_building()` takes a per-type roof clutter density; Mid-Century (residential) gets about 0 so
      it loses the commercial satellite dish, vents and AC units
- [ ] `toon_kit.shape("arch")` doesn't emit a duplicate closing vertex when `h <= w/2` (it inverted bevel normals);
      remove the workaround in `suburban_types.py` once it's fixed
- [ ] Before/after renders via `render_assets.py --only suburban`, and a GLB round trip

## Comments

- 2026-12-06: Filed from the coordinator's review of ticket 34 (sheets in `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/34/`). Items 4 and 5 were reported by the
  ticket 34 agent. GLB size (18–26 MB per house) is logged on ticket 39.
