# 55: RV and caravan body materials read as tiled grime

**Status:** in-progress
**Blocked by:** none
**Found:** 2026-12-06, coordinator re-review of ticket 37 (`renders/52/after-all/rv-*.png`, close-up `renders/review/zoom-rv-road.png` in the coordinator scratchpad)
**Files:** `scripts/blender/suburbs.py` (RV builders)

## Problem

- Class A motorhome and travel trailer: the white gelcoat body carries a repeating square blotch pattern (looks like a stone/plaster texture tiled on the panels). Real RV gelcoat is smooth, glossy, with soft streaks under the roof edge and around windows.
- Windows on all RVs are flat black with no reflection, tint or frame rubber.
- Aluminium caravan: blotchy dented-patch texture instead of polished/brushed aluminium panels with visible rivet lines and panel seams; the front window band is a dark slab.

## Acceptance

- [ ] Smooth glossy gelcoat with subtle streak weathering, no tiled pattern visible at 3 m
- [ ] Tinted, reflective window glass (transmission or dark glass with clearcoat) with rubber surrounds
- [ ] Aluminium caravan: brushed/polished panels, rivet rows and seams, wraparound front windows reading as glass
- [ ] Before/after renders via `render_assets.py --only rv-`; GLB round trip keeps the look

## Comments
