# 01: Fix vehicles ?scene missing IBL, road z-fighting, car collisions & rocket FX pad clipping

**What to build:** Fix four high-impact bugs in `threejs-vehicles`: add `skyEnvironment` IBL + fog + `AgXToneMapping` to `liveScene()`, eliminate coplanar road z-fighting, migrate road vehicles to collision-avoiding `Traffic`, and fix rocket exhaust slot overflow & pad-interior spill plume height.

**Priority:** P0
**Photorealism Audit:** `threejs-vehicles` (`vehicles.ts`: 2.9/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `liveScene()` in `example/vehicles/vanilla/vehicles.ts` sets `scene.environment = skyEnvironment(...)` (modulated in `setNight()`), `AgXToneMapping`, and atmospheric `scene.fog`, giving metallic/clearcoat cars real sky reflections
- [ ] Road traffic in `liveScene()` runs on `Traffic` (`packages/vehicles/src/traffic.ts`) with headway & junction yielding — zero rear-ending or overlapping vehicles after 30 s
- [ ] `roadMesh()` (`vehicles.ts:628-651`) has zero coplanar `y = 0.03` z-fighting stripes across streets/intersections
- [ ] Unit test verifies 1-stage rocket at `t = 0.5 s` emits both pad spill plumes and the main engine plume (`fx.count >= 3`) above `y = 1.0` (not lost to capacity or buried in the raised concrete pad)

## Visual Defects / Root Cause
- **Missing IBL (`vehicles.ts:93` vs `:343-460`):** `gallery()` sets `skyEnvironment(renderer, scene)`, whereas `liveScene()` never sets `scene.environment`, making clearcoat/chrome/glass dark in `?scene`. Also `vehicles.ts:47` uses `ACESFilmicToneMapping`.
- **Rear-end collisions (`night.jpg`):** `liveScene()` (`:389-390,439-456`) drives 140 cars + 30 bikes on raw `Fleet` (`route: { kind: 'roads' }`) instead of `Traffic`.
- **Coplanar z-fighting (`hero.jpg`):** `roadMesh()` (`:628-651`) overlays separate intersecting road rectangles at identical `y = 0.03`.
- **Rocket FX overflow (`packages/vehicles/src/fleet.ts:239,539-556`):** `fxCapacity` sums `exhausts.length + 1`; for a 1-stage rocket (`exhausts.length = 1`), emitting 2 pad spill plumes fills both slots and drops the main engine exhaust. Also spill plumes emit at `a[v*4+1] + 0.5` inside the raised `y = 0..1` launchpad (`models.ts:1322`).

## Implementation
- `example/vehicles/vanilla/vehicles.ts`: Switch to `AgXToneMapping`, initialize `skyEnvironment` + `scene.fog` in `liveScene()` and modulate `environmentIntensity` in `setNight()`, switch road cars/bikes to `Traffic`, and fix `roadMesh` coplanar overlap (or use `RoadSurface`).
- `packages/vehicles/src/fleet.ts:239,539-556`: Allocate `+ 3` FX slots per rocket (`kind === 'rocket'`) and move spill plume origin to `a[v*4+1] + 1.08` above pad top.
