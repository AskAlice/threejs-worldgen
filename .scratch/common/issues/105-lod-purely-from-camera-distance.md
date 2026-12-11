# 105: LOD is chosen purely by distance from the camera

**Status:** in-progress
**Blocked by:** None (can start immediately). Browser checks need headless WebGPU working again (see common 103).

**Rule (maintainer, 2026-12-10):** every level-of-detail choice is driven by the distance from the current camera to
the object. That covers mesh level, impostor vs mesh, density, streaming radius, shadow casting by level, and hiding.
Nothing is fixed at creation, set by a preset or URL flag, or measured from the orbit target, the world origin or a
fixed centre. Static level *definitions* (switch distances, `simplifiedDetail`, `lodDistances`) are fine; they say
where levels switch, not which one is used.

Audit from reading the code, 2026-12-10, nothing run. Already correct: terrain quadtree (`biomes/src/terrain.ts:346`),
scatter and tree switching (`scatter/src/scatter.ts:436,577`), corn (`grass/src/corn.ts:425-445`), the grass shader fade,
fauna (`fauna/src/layer.ts:377`), water rings and rivers, terrain/cloud/city shader fades (`cameraPosition`), and city
full/simple/hide per building (`city/src/city.ts:980-1009`).

## Violations

| # | Where | What | Keyed on | Fix |
|---|---|---|---|---|
| 1 | `example/shared/demo-world.ts:1095`, `example/worldgen/shared/world-scene.ts:784`, `example/worldgen/vanilla/world.ts:68`, `gallery.ts:95` | Whether trees have an impostor level at all | `?impostors` URL flag; renderer `null` by default | Impostors on by default. Bake lazily when the camera first nears the far band, so load time (common 103) doesn't regress. Without them the simplified mesh stretches out to `farD` (`trees/src/layers.ts:194`). |
| 2 | `packages/grass/src/grass-settings.ts:192-208` (`'ambient'` at `world-scene.ts:866`) | Blade density × 1 / 0.68 / 0.4 | Preset string | Fold into the distance curve (`lods[].density`), or drop it |
| 3 | `packages/grass/src/grass-tiles.ts:330-331,454` | Tile streaming, blades per cell, segment level | Camera XZ only (height ignored) | 3D distance with the height term corn uses (`corn.ts:445`). A camera 300 m up gets full density below it today. |
| 4 | `packages/crowd/src/crowd.ts:239,554` | Near (CPU pose) vs far (baked GPU) agent tier | `focus`, default `options.center` (XZ) | Take a `camera` and read its world position each tick. Remove the demo workarounds (`example/crowd/vanilla/crowd.ts:144`, `crowd/src/react.tsx:66`). |
| 5 | `packages/city/src/blender-city.ts:626-744` | Blender catalog buildings and props | Nothing: always full detail, always cast shadows, never hidden (excluded from the batches, so even `lod.hide` doesn't apply) | Per-placement hide/simple driven from `City.updateLod` |
| 6 | `packages/city/src/wfc-buildings.ts:954-1010` (`CityWfcView`) | WFC buildings | Nothing: always full detail, `castShadow: true` | Same as #5 |
| 7 | `packages/sky/src/sky.ts:439,503`; `demo-world.ts:1460-1482`; `world-scene.ts:1533,634`; `example/city/vanilla/city.ts:371`; `gallery.ts:73` | Where the sun shadow frustum is centred (where shadow detail goes) | `follow(controls.target)` | Centre on the camera, or a point a set distance along the view ray. `world-scene.ts:634` fixes it at ±170 m around the target while the camera can be 350 km away. |
| 8 | `example/city/vanilla/city.ts:364-366`, `city-r3f.tsx:179`, `city-scenery.ts:578` | Shadow extent and traffic `outerRadius` | Camera-to-target distance (zoom) | Camera height above ground or distance to the city bounds |
| 9 | `world-scene.ts:660,1526-1530` | Weathering `StateField` 1 km window | `controls.target` XZ | Centre on `camera.position` XZ |

Also: city roads toggle as one network by camera distance to the city's bounding circle (`city.ts:1009`), which is
camera-based but coarse. Per-segment would be better. City simple-level geometry casts shadows at every distance
(`city.ts:557`).

## Acceptance

- [ ] #5 and #6: Blender and WFC city assets get distance-based simple/hide levels and stop casting shadows past the
      shadow range
- [ ] #2 and #3: grass density and streaming come only from 3D camera distance
- [ ] #1: tree impostors are on by default without adding to time-to-first-frame
- [ ] #7 and #9: shadow frustum and `StateField` follow the camera, not the orbit target
- [ ] #4: crowd tiers read the camera; demo workarounds removed
- [ ] #8: zoom proxies replaced by a camera-height or camera-to-bounds measure
- [ ] A test per package: moving only the camera (target fixed) changes the selected level; moving only the target
      (camera fixed) does not
- [ ] Before/after captures at street level, 400 m and 2 km show no popping regressions; frame time is no worse

## Comments

- **2026-12-10** — Filed from the maintainer's suspicion that some LOD code was static and not tied to camera
  distance. It was confirmed in 9 places (table above); the big systems were already correct.
- **2026-12-10** — Implementation started with 4 parallel worktree agents on disjoint files: city (#5, #6, #8, city
  part of #7), grass (#2, #3), example shared/worldgen + trees/sky/weathering (#1, #7, #9), crowd (#4). Browser checks
  are still blocked: headless `requestAdapter()` returns `null` because the loaded NVIDIA kernel module (580.196) no
  longer matches the userspace libraries (620.85, reinstalled at 18:25). A reboot should load the matching module.
