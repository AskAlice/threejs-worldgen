# 59: Downtown street asphalt and world lawn still tile visibly

**Status:** resolved
**Blocked by:** 54 and 57 if done through `toon_kit`/`bake.py` (same files); otherwise none
**Found:** 2026-12-06, ticket 56 agent report, confirmed in coordinator review (`renders/56/after/world-avenue.png`)
**Files:** `scripts/blender/city_street.py` (street asphalt), `scripts/blender/world.py` (ground `Lawn`), possibly `scripts/blender/bake.py`

## Problem

- `city_street.py` builds downtown asphalt with `mat("Asphalt", ...)` instead of `roads.road_materials()`. Raw CC0 `asphalt_02` has a prominent vertical crack that `bake.py` repeats every 3 m, so the downtown street shows the old tiling that ticket 56 removed from suburban roads. Other `asphalt`-archetype users (`Roof Tar`) inherit it.
- The world ground `Lawn` plane uses `mat("Lawn", ...)` at a 2.5 m tile; beside the upgraded median it reads as a flat uniform green.

## Acceptance

- [x] Downtown street uses the ticket 56 asphalt (or `bake.py` synthesizes `asphalt_02` without the repeating crack)
- [x] World lawn has a non-repeating baked grass/soil texture with macro colour variation, no visible tile period at 5–200 m
- [x] `world-downtown-street`, `world-avenue` and `world-overview` before/after renders; `world.py --seed 3 --check` ok

## Comments
- 2026-12-06: Added crack-free stochastic patchwork synthesis (`_synthesize_patchwork`) for `asphalt` and `grass` in `scripts/blender/bake.py`, switched `city_street.py`'s `GD Street` geometry nodes to 1:1 metric `UVMap` attributes + `roads.road_materials()`, and shared `toon_kit.world_lawn_material()` (`18 m x 18 m` non-repeating macro meadow/soil bake) across `city_street.py` and `world.py`. Verified `world.py --seed 3 --check` passes (`check: ok`).
