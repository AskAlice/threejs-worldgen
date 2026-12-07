# 59: Downtown street asphalt and world lawn still tile visibly

**Status:** done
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

- 2026-12-06: Upgraded downtown street asphalt in `scripts/blender/city_street.py` and world ground `Lawn` in `scripts/blender/world.py` (both strictly GLB-retainable via baked PBR PNGs + glTF `TEXCOORD_0` / `COLOR_0`; no edits to `roads.py`, `toon_kit.py`, or `bake.py`):
  - **Downtown street asphalt (`scripts/blender/city_street.py`):** Switched `mats["asphalt"]` from `mat("Asphalt", ...)` to `roads.road_materials()["asphalt"]` (`GD Road Asphalt Base`, ticket 56's 2048×2048 28 m × 28 m stochastically synthesized crack-free CC0 aggregate PBR set with sparse meandering tar-sealed cracks). Also fixed a missing-UV bug on the downtown asphalt geometry in `build_street_group()` (the `GeometryNodeMeshCube` had no `UVMap` attribute at all, so the surface previously sampled a single texel): stored exact 1:1 metre `UVMap = (X, Y, 0)` (`FLOAT2`, `CORNER`) on `asphalt` while keeping `COLOR_0` absent on `Street` so joined non-asphalt strips (`Sidewalk`) never receive zeroed vertex colours on GLB export.
  - **World lawn (`scripts/blender/world.py`):** Added local baker `_bake_world_lawn()` (`LAWN_BAKE_VERSION = 2`) baking a seamless 2048×2048 (`28 m × 28 m`, 73 px/m) grass/soil PBR set (`world_lawn_a5da3fdc9eeb_{basecolor,orm,normal}.png`) via `roads._synthesize_seamless_cc0` over 1024 px CC0 `grass_ground` and `brown_mud_dry` (multi-tone olive/meadow grass, sunlit dry straw thatch, fine scattered dark loam soil peeks, blended CC0 + turf-height normal map, matte roughness 0.80–0.98, stationary low-frequency energy so no 28 m landmark repeats). Replaced the 8-vertex `Ground` box with `_build_world_ground()` (`step = 16.0 m`, 12,144 verts / 11,939 quads, top at `z = -0.03`, closed perimeter skirt to `z = -0.4`), exact 1:1 metre `UVMap`, and non-repeating world-space `COLOR_0` (`Color`, `BYTE_COLOR`, `CORNER`) computed from domain-warped anisotropic multi-scale quintic value noise across 34–380 m wavelengths (`_lawn_macro_color()`) multiplied with `BaseColorTex` in `"World Lawn"`.
  - **Verification:**
    - `blender -b --factory-startup --python scripts/blender/world.py -- --seed 3 --check` -> exited 0 (`check: ok`; 10 city building types, 186 suburban houses, 30 cul-de-sacs, 2 supermarkets, 30 RV pads, 223 parked cars; rural 288,978 corn plants, 78,588 wheat plants).
    - GLB round trips:
      - `downtown-street-piece.glb` (19,181,596 bytes; 2 primitives `Sidewalk` and `GD Road Asphalt Base`, both with `POSITION`, `NORMAL`, `TEXCOORD_0`; 6 textures/images; `KHR_texture_transform` scale `1/28 = 0.035714`) re-imported into an empty scene and rendered identically.
      - `world-lawn-patch.glb` (20,619,440 bytes; 1 primitive `World Lawn` with `COLOR_0`, `NORMAL`, `POSITION`, `TEXCOORD_0`; 3 textures/images; `KHR_texture_transform` scale `1/28 = 0.035714`) re-imported into an empty scene and rendered identically at 5–100 m.
  - **Follow-ups noted (outside owned files, not modified):**
    - `scripts/blender/city_street.py` `sidewalk` mesh (from `GeometryNodeMeshBoolean`) also has no `UVMap` attribute, so downtown sidewalks render as a single uniform colour instead of showing their baked concrete paving joints.
    - `scripts/blender/bake.py` still uses raw `asphalt_02` (with its 3 m vertical crack) for other `asphalt`-archetype callers such as `Roof Tar`; synthesizing the crack-free band inside `bake.py` once tickets 54/57 land would remove that crack globally.
  - **Renders:**
    - Before:
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/before/world-overview.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/before/world-downtown-street.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/before/world-farm-aerial.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/before/world-avenue.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/before/world-cul-de-sac.png`
    - After:
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/after/world-overview.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/after/world-downtown-street.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/after/world-farm-aerial.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/after/world-avenue.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/after/world-cul-de-sac.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/after/downtown-street-glb-roundtrip.png`
      - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/59/after/world-lawn-glb-roundtrip.png`
- 2026-12-06 (coordinator review): accepted. Downtown asphalt shows fine aggregate grain, no 3 m crack repeat; avenue lawn close-up has no tile period, no camo. Overview dry-soil patches lean orange-brown, plausible late-summer; leave. Sheets: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/review/r59.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/review/r59-asphalt.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/review/r59-lawn.png`. Follow-ups moved to ticket 60.
