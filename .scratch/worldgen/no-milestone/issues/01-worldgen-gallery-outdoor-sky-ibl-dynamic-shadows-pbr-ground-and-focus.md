# 01: Upgrade worldgen Asset Gallery to outdoor Sky IBL, tracking shadows, WorldTerrain, dielectric water & focus camera

**What to build:** Replace indoor `RoomEnvironment` IBL, solid `#9cc4e4` background, static `[-3000, 2000]` shadow frustum, coarse clay `worldGround`, `metalness: 0.1` water, and clipped random road slabs in `example/worldgen/vanilla/gallery.ts` with `threejs-sky`, `WorldTerrain`, `threejs-water`, camera-tracking shadows, and an eye-level asset focus preset.

**Priority:** P1
**Photorealism Audit:** `threejs-worldgen` (`gallery.ts`: 4.5/10 — up from 3.0/10 after sun-target shadow fix)
**Parallel Wave:** Wave 1 (parallel)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `example/worldgen/vanilla/gallery.ts` replaces indoor `RoomEnvironment` and `#9cc4e4` void with `threejs-sky` (`Sky` + outdoor PMREM IBL + aerial haze) so vehicles/glass reflect sky and horizon
- [ ] `sun.target` / `sun.position` track `controls.target` (texel-snapped) with tuned `bias`, `normalBias`, and `radius` so shadows remain crisp anywhere the user orbits
- [ ] Coarse clay ground (`worldGround`) and `metalness: 0.1` water plane are replaced by `WorldTerrain` (or PBR textured terrain) and dielectric `threejs-water` (or ripple/Fresnel water), and random `spawn()` omits floating isolated road slabs
- [ ] Selecting or spawning an asset offers an unobstructed eye-level "Focus asset" camera frame (and initial overview doesn't clip the rocket top)

## Owned Files (Disjoint Scope)
*Do not edit `example/world.html`, `example/worldgen/vanilla/world.ts`, or `example/demos.html` (parallel `worldgen #02` and Wave 2 `common #29` handle those).*
- `example/worldgen/vanilla/gallery.ts`

## Visual Defects / Root Cause
- Even after fixing the initial shadow target (`sun.position` / `sun.target` at `[-3000, 2000]`), `example/worldgen/vanilla/gallery.ts` still uses indoor `RoomEnvironment` (`:45`), solid `#9cc4e4` background (`:41-43`), static shadow frustum, bare 7 m clay `worldGround` (`:63-68`), unrippled `metalness: 0.1` water (`:69-78`), floating disconnected road quads, and a 135 m initial camera (`+90, +55, +90`) that clips the rocket and shrinks props/fauna.

## Implementation
- `example/worldgen/vanilla/gallery.ts`: Integrate `Sky` + outdoor PMREM IBL + haze, texel-snapped camera-tracking shadow frustum, `WorldTerrain` + `threejs-water`, filter orphaned road pieces from `spawn()`, and add an auto-frame eye-level inspect camera alongside clean default framing.

## Related
- #29, worldgen #02
