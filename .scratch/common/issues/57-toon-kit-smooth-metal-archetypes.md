# 57: toon_kit smooth painted/brushed metal and rubber archetypes; glass-box opt-out

**Status:** blocked
**Blocked by:** 43 (part 43a renders the tilesets through `toon_kit`); run together with 54 (same file)
**Found:** 2026-12-06, ticket 55 agent report, confirmed in coordinator review
**Files:** `scripts/blender/toon_kit.py`, `scripts/blender/bake.py`

## Problem

- `toon_kit.mat(archetype="metal")` always uses the `metal_plate_02` texture, which shows 2 m blotches on painted or smooth metal (RV bodies before ticket 55, rooftop AC units, carts, silos). `Rubber` uses `asphalt_02`. Ticket 55 worked around this with local baked materials in `suburbs.py`.
- `Part.box()` Case C (around `toon_kit.py:850`) treats any thin glass box with `y0 < FACE + REVEAL + 0.01` as a building window. Props placed at negative Y (RV curb-side windows) hit it by accident.

## Acceptance

- [ ] New archetypes `gelcoat`, `painted_metal`, `brushed_metal`, `rubber` with smooth baked textures; existing callers that are painted/smooth switched over (AC units, carts, silos, rooftop clutter)
- [ ] Case C applies only to building modules (scope check or `Part` opt-out flag)
- [ ] Optional: move ticket 55's local RV materials onto the new archetypes if the look holds
- [ ] Before/after renders of every affected asset; GLB round trip; `world.py --seed 3 --check` ok

## Comments
