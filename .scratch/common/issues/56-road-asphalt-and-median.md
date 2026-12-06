# 56: Road asphalt reads as tiled slabs; avenue median is flat green

**Status:** in-progress
**Blocked by:** none
**Found:** 2026-12-06, coordinator re-review of ticket 38 (`renders/52/after-all/road-*.png`, close-up `renders/review/zoom-rv-road.png` in the coordinator scratchpad)
**Files:** `scripts/blender/roads.py`, `scripts/blender/world.py` (`road_materials()`)

## Problem

- Asphalt shows a visible square grid with repeating rectangular patches: it reads as concrete paving slabs, not asphalt. Texture tiling is obvious on the cul-de-sac bulb.
- Avenue median is a uniform bright green strip with no grass, soil or curb detail.

## Acceptance

- [ ] Asphalt with aggregate grain, no visible tile period at 5–50 m (larger texture scale plus a low-frequency variation layer baked to the texture, or a non-repeating macro mask)
- [ ] Wheel-path darkening and occasional crack sealing instead of the repeating patch rectangles
- [ ] Median with curb, grass/soil texture and colour variation
- [ ] Before/after via `render_assets.py --only road-`; GLB round trip keeps the look; `world.py --seed 3 --check` ok

## Comments
