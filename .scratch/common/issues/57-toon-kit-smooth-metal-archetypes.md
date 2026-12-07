# 57: toon_kit smooth painted/brushed metal and rubber archetypes; glass-box opt-out

**Status:** done
**Blocked by:** none (run together with 54, same files)
**Found:** 2026-12-06, ticket 55 agent report, confirmed in coordinator review
**Files:** `scripts/blender/toon_kit.py`, `scripts/blender/bake.py`

## Problem

- `toon_kit.mat(archetype="metal")` always uses the `metal_plate_02` texture, which shows 2 m blotches on painted or smooth metal (RV bodies before ticket 55, rooftop AC units, carts, silos). `Rubber` uses `asphalt_02`. Ticket 55 worked around this with local baked materials in `suburbs.py`.
- `Part.box()` Case C (around `toon_kit.py:850`) treats any thin glass box with `y0 < FACE + REVEAL + 0.01` as a building window. Props placed at negative Y (RV curb-side windows) hit it by accident.

## Acceptance

- [x] New archetypes `gelcoat`, `painted_metal`, `brushed_metal`, `rubber` with smooth baked textures; existing callers that are painted/smooth switched over (AC units, carts, silos, rooftop clutter)
- [x] Case C applies only to building modules (scope check or `Part` opt-out flag)
- [ ] Optional: move ticket 55's local RV materials onto the new archetypes if the look holds
- [x] Before/after renders of every affected asset; GLB round trip; `world.py --seed 3 --check` ok

## Comments
- 2026-12-06 (from 43a): add to scope: `Part.obj()` always overwrites UVs via `_project_uvs()` and forces `harden_normals = True`; add `preserve_uvs` / `harden_normals` arguments (43a worked around it with `_finalize_wfc_tile_object()` in `wfc_tiles.py`).
- 2026-12-06: Added smooth GLB-safe baked archetypes `gelcoat`, `painted_metal`, `brushed_metal`, `rubber` in `scripts/blender/bake.py` (`SMOOTH_ARCHETYPES`, `_bake_smooth_maps()`) and `scripts/blender/toon_kit.py` (`_NORMAL_STRENGTH`, `_infer_archetype`, `_tune_surface_params`, `palette()`, `interior_palette()`). Switched painted/smooth callers in owned files: `scripts/blender/rural.py` (`silo()`), `scripts/blender/suburbs.py` (`cart_corral()` only; RV code left untouched per brief), `scripts/blender/building_types.py`, `scripts/blender/suburban_types.py`, `scripts/blender/rural_types.py`. Scoped `Part.box()` Case C strictly to building modules (explicit `building_module=True` in `building_types.build_modules()` plus unit-cell bounds/slab scope check when `building_module is None`) and added backward-compatible `auto_glaze` / `building_module` opt-outs on `Part.__init__` / `Part.box()` and `preserve_uvs=False` / `harden_normals=True` on `Part.obj()`.
  - Unmet / follow-up items (why status stays `in-progress` and box 1 stays unticked):
    - `scripts/blender/city_street.py:45-52` rooftop clutter materials (`AC Grey`, `Clutter Steel Dark`, `Clutter Copper Pipe`, `Dish Reflector`, `Skylight Frame`) could not be switched in this wave because agent 59 owns `city_street.py`; switch them to `painted_metal`/`brushed_metal` in a follow-up (`P["charcoal"]`, `P["rubber"]`, and `P["chrome"]` used in clutter already switched via `toon_kit.palette()`).
    - Optional RV material migration in `scripts/blender/suburbs.py` skipped per task instructions ("not the RV code").
  - Verification:
    - Unit assertions (4 new smooth archetypes, `palette()` rubber/chrome/charcoal, Case C non-interception on props and opt-outs, Case C interception on building modules, `Part.obj(preserve_uvs=True, harden_normals=False)` + defaults): PASS (`ALL_UNIT_ASSERTIONS_PASSED`).
    - `blender -b --factory-startup --python scripts/blender/world.py -- --seed 3 --check`: PASS (`check: ok`).
    - GLB round trips:
      - `prop-cart-corral.glb` (17,930 verts, 7 materials, 21 images, 1.19 MB): source vs GLB diff `0.01`.
      - `farm-silo-harvestore.glb` (10,706 verts, 6 materials, 18 images, 2.86 MB): source vs GLB diff `0.01`.
      - `city-library.glb` (265,761 verts, 25 materials, 75 images, 21.1 MB): source vs GLB diff `0.02` (`0.14` close-up).
  - Renders & contact sheets:
    - Before/after dirs: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/before/` and `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/after/`
    - Contact sheets:
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/sheets/sheet-props-farm-world.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/sheets/sheet-city-buildings-p1.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/sheets/sheet-city-buildings-p2.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/sheets/sheet-city-modules-p1.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/sheets/sheet-city-modules-p2.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/sheets/sheet-suburban-rural-buildings.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/sheets/sheet-suburban-rural-modules.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/sheets/sheet-glb-roundtrip.png`
    - GLB round-trip renders:
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/glb/prop-cart-corral-src.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/glb/prop-cart-corral-glb.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/glb/farm-silo-harvestore-src.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/54-57/glb/farm-silo-harvestore-glb.png`
- 2026-12-06 (coordinator review): Accepted and committed. Remaining box: switch rooftop clutter in `city_street.py:45-52` (`AC Grey`, `Clutter Steel Dark`, `Dish Reflector`, `Skylight Frame` → `painted_metal`; `Clutter Copper Pipe` → `brushed_metal`) after ticket 59 lands.
- 2026-12-06 (ticket 60): Switched rooftop clutter in `scripts/blender/city_street.py` (`AC Grey`, `Clutter Steel Dark`, `Dish Reflector`, `Skylight Frame` -> `painted_metal`; `Clutter Copper Pipe` -> `brushed_metal`), verified with 3 m rooftop renders and `clutter-ac.glb` round trip; box 1 closed.
- 2026-12-06 (coordinator): closed with ticket 60 (rooftop clutter switched).
