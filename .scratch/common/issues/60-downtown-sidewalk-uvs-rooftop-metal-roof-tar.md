# 60: Downtown sidewalk UVs, rooftop clutter smooth metals, crack-free Roof Tar

**Status:** open
**Blocked by:** none (single Blender agent rule, ticket 29)
**Found:** 2026-12-06, ticket 59 and 57 agent reports, confirmed in coordinator review
**Files:** `scripts/blender/city_street.py`, `scripts/blender/bake.py`

## Problem

- `city_street.py` downtown `sidewalk` mesh (from `GeometryNodeMeshBoolean`) has no `UVMap`, so sidewalks render one flat colour without paving joints.
- `city_street.py:45-52` rooftop clutter still uses old textured `metal` (`AC Grey`, `Clutter Steel Dark`, `Dish Reflector`, `Skylight Frame` should be `painted_metal`; `Clutter Copper Pipe` should be `brushed_metal`). Remaining box of ticket 57.
- `bake.py` `asphalt` archetype still tiles raw `asphalt_02` with its 3 m vertical crack; other callers (`Roof Tar`) inherit it. Ticket 56/59 synthesis (`roads._synthesize_seamless_cc0`) is the fix.

## Acceptance

- [ ] Sidewalk has 1:1 metre `UVMap`; paving joints visible in `world-downtown-street`
- [ ] Rooftop clutter on smooth archetypes; no 2 m blotches on AC units
- [ ] `asphalt` archetype crack-free; `Roof Tar` checked on a flat-roof building
- [ ] Before/after renders; GLB round trip; `world.py --seed 3 --check` ok

## Comments
