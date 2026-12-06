# 51: Farm structures follow-ups from the ticket 35 review

**What to build:** Fix the realism nits the coordinator saw in the ticket 35 renders, plus two shared-file items the
agent reported. Same GLB constraint as ticket 28's children: only changes a glTF/GLB export retains; no renderer, sky,
lighting, layout or camera work.

**Files:** `scripts/blender/rural.py` (`silo`, `hay_bale` and their helpers only); `scripts/blender/toon_kit.py`
(items 3–4)

**Blocked by:** 36 (edits `rural.py`; land it first). Items 3–4 touch `toon_kit.py`: run them only while no other
agent edits or imports it mid-run (ticket 45).

**Status:** ready-for-agent

## Acceptance

- [ ] Concrete stave silo: hoops at real spacing (sparser near the top), and staves read as weathered grey concrete
      with stave joints, staining and rust drips; no white "wire cage" look from a distance
- [ ] Round bale end: the windrow spiral is irregular (varying width, breaks, loose straw), not even concentric rings
- [ ] `toon_kit.CELL_SIZES["Chicken Coop"]` matches the coop's new (2.0, 2.15) cell
- [ ] `toon_kit.window()` frame depth is parameterised, so the Machine Shed's 5 m cell doesn't get a 17.5 cm-deep
      surround
- [ ] Before/after renders via `render_assets.py --only farm-`, and a GLB round trip

## Comments

- 2026-12-06: Filed from the coordinator's review of ticket 35 (sheets in `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/35/sheets/`).
- 2026-12-06: Added from ticket 36: `Farmer.field` still reports corn and wheat plant counts from the old spacing
  (0.76×0.60 and 0.50×0.50), while `crop_group()` now plants at 0.27 m and 0.34 m (about 2.2× denser). Pass the
  real spacing and drop the multiplier inside `crop_group()`, so `world.py --check` counts are true.
