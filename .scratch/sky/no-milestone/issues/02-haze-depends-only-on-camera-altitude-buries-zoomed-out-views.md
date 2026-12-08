# 02: Haze depends only on camera altitude, so zoomed-out low views are buried in fog

**What to build:** Make the scene haze that `Sky` drives scale with what the camera is looking at, not only with how high it is.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] A camera 10–30 km from its target but only 0.5–5 km up sees the target clearly, with haze that still thickens towards the horizon.
- [ ] Ground views keep today's look (the `fogDensity` the host sets).
- [ ] Sky demo before/after at 10 and 30 km dolly-out, with fps.

## Cause

* `DayNight` sets `scene.fog.density = fogDensity * hazeFade` every frame (`packages/sky/src/day-night.ts`).
* `hazeFade = 1 - smoothstep(troposphere, karman, altitude)`: camera altitude only.
* An orbit-controls dolly-out stays low, because it keeps the view angle. With the sky demo's `fogDensity` 0.00022 (FogExp2, 50 % at ≈ 3.8 km), the target at 10–30 km is fully fogged and the frame turns pale blue.

## Workaround in place

* The sky demo (`example/sky/vanilla/sky.ts`) clamps the density after `sky.update()`: `min(density, 0.6 / distance(camera, target))`. The target is then at most ~30 % fogged.
* Other hosts get the altitude-only behaviour.

## Ideas

* Fold view distance (or the controls target) into `hazeFade`.
* Or replace FogExp2 on planet worlds with the atmosphere's own aerial perspective (transmittance plus in-scatter along the view ray), which already exists for the sky dome.

Related: biomes #79 (zoom-out detail gap), where this was found.

## Comments

- **2026-12-08** — Filed while fixing biomes #79. Evidence: sky demo dolly-out at 10 km. With fog the frame is pale blue; with fog off, or the clamp above, it shows coast, lakes and ridges.
