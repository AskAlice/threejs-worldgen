# 52: Shared Blender kit fixes collected from tickets 48, 49 and 51

**What to build:** Small fixes in shared Blender files that the per-area agents found but weren't allowed to touch
(other agents import these files mid-run). One agent does them all at once while no other Blender agent is running.
Same GLB constraint as ticket 28's children.

**Files:** `scripts/blender/toon_kit.py`, `scripts/blender/gd_building.py`, `scripts/blender/city_street.py`

**Blocked by:** runs only when no other Blender agent is active (36, 48, 51 and 43's Blender side must be idle).
Tickets 48 item 4–5, 49 item 4 and 51 items 3–4 are done here.

**Status:** ready-for-agent

## Acceptance

- [ ] `toon_kit.shape("arch")`: no duplicate closing vertex when `h <= w/2`; remove the workaround in
      `suburban_types.py` (from 48)
- [ ] `gd_building.make_building()`: per-type roof clutter density; Mid-Century gets about 0 (from 48)
- [ ] `toon_kit.CELL_SIZES`: Fire Station (4.2, 4.2) and Chicken Coop (2.0, 2.15) match their types (from 49, 51)
- [ ] `toon_kit.window()`: frame depth parameterised, so large cells (Machine Shed, 5 m) get slim surrounds (from 51)
- [ ] `toon_kit` `Part.text()`: default `resolution_u` lowered to 3–4 (about 2.6k → under 1k triangles per sign)
      (from 49)
- [ ] `toon_kit._build_window_interior()`: arched treatments aren't hidden behind `reveal_liner`; dark-framed windows
      show room or blind detail without per-module backing (from 49)
- [ ] `city_street` clutter AC unit: fewer bevel segments (about 3k → about 1k triangles) (from 49)
- [ ] The glTF exporter warning "More than one shader node tex image used for a texture" from the shared ORM image in
      `toon_kit.mat()` is fixed or documented as harmless (from 34, 35, 45)
- [ ] `world.py --seed 3 --check` passes; before/after renders of affected assets; GLB round trip

## Comments

- 2026-12-06: Collected by the coordinator from the follow-up notes of tickets 34, 35, 45 and 49.
- 2026-12-06: Added from ticket 36: in `toon_kit.mat()`, when `sheen > 0`, export `Sheen Weight = 1.0` with
  `Sheen Tint = (s, s, s, 1)`. Today Weight = s with a white tint exports `sheenColorFactor = [1, 1, 1]` and
  re-imports as full sheen, a chalky veil on dark materials. `rural._baked_organic_mat` already does this.
