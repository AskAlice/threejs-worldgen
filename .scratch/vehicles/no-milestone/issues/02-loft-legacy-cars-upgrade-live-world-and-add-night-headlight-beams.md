# 02: Loft legacy 2-box cars, replace blockout ?scene terrain/sea/blocks & add night headlight road beams

**What to build:** Replace the 2-box origami car geometry in `packages/vehicles/src/models.ts` with `loftBody()` + `smoothWheel()`, upgrade `liveScene()` in `example/vehicles/vanilla/vehicles.ts` with weathered textured ground, `Ocean`, `Sky`, windowed buildings, and `VehicleExhaust`, and add road-projected night headlight pools.

**Priority:** P1
**Photorealism Audit:** `threejs-vehicles` (`vehicles.ts`: 2.9/10)
**Blocked by:** #01
**Status:** ready-for-agent

- [ ] Legacy `sedan`, `hatchback`, `suv`, `van`, and `bus` in `MIXED_CARS` use smooth `loftBody()` silhouettes and recessed arches/wheels (zero diagonal pinched roof quads as in `snow.jpg`)
- [ ] `liveScene()` uses weathered textured land (`snow`/`wetness` unified with parked/moving cars), `threejs-water` `Ocean` synced with `Fleet` `waves`, `threejs-sky`, windowed building facades, and attached `VehicleExhaust`
- [ ] Land vehicles project additive/lit warm headlight beam decals (and subtle taillight bounce) onto road surfaces when `uniforms.lights > 0`
- [ ] `packages/vehicles` tests, `check:options`, and day/night/snow/harbour captures pass

## Visual Defects / Root Cause
- **Legacy origami cars (`snow.jpg`, `models.ts:196-265`):** Legacy models use 2 tapered `m.box()` stacks with sharp diagonal roof triangulation and flat boxes instead of `loftBody()`.
- **Blockout world (`vehicles.ts:346-358,654-672`):** `land`/`beach`/`sea` are flat solid `#6b8f45`/`#d8c79a`/`#2b6f8a` planes that never receive snow (`snow.jpg`) and ignore `Ocean`; `blocks()` are blank beige cubes; `VehicleExhaust` isn't attached in `liveScene()`; `night.jpg` lights only tiny headlight lenses (`material.ts:89`) with zero road illumination.

## Implementation
- `packages/vehicles/src/models.ts`: Refactor legacy car builders (`:160-307`) to `loftBody()` + `smoothWheel()`.
- `packages/vehicles/src/fleet.ts` & `material.ts`: Add instanced ground-projected headlight pool geometry driven by `uniforms.lights`.
- `example/vehicles/vanilla/vehicles.ts`: Wire `Sky`, `Ocean` (sharing `waves`), weathered ground shader, windowed buildings (or `City`), `RoadSurface`, and `VehicleExhaust`.
