# 85: Enable shadows, outdoor sky IBL, triplanar rock strata & heightfield cavity AO on WorldTerrain

**What to build:** Upgrade landscape-range `WorldTerrain` surface detail and lighting in `example/biomes/vanilla/terrain.ts` with terrain/mountain shadow casting, sky PMREM IBL shared with `Ocean`, per-vertex heightfield cavity AO, and triplanar stratified rock shading.

**Priority:** P1
**Photorealism Audit:** `threejs-biomes` (`terrain.ts`: 7.5/10 overall; 6.0/10 at close mountain/coast views)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `buildChunk` outputs 1-channel heightfield curvature / ridge-valley cavity AO packed into terrain vertex data without regressing chunk build speed
- [ ] `createTerrainMaterial` renders triplanar sedimentary strata and fractured cliff detail on steep slopes (`slope > rockSlope`) instead of scalar-only `mx_noise_float`
- [ ] `example/biomes/vanilla/terrain.ts` enables directional shadow casting near the camera and shares a live sky PMREM environment map with `Ocean`
- [ ] `threejs-biomes` tests, options coverage, typecheck, and visual verification pass

## Visual Defects / Root Cause
- Close-up and aerial mountains appear overly smooth and Play-Doh-like because `packages/biomes/src/terrain-material.ts:186-310` relies solely on isotropic scalar `mx_noise_float` without stratified geological layers or crevice darkening.
- `example/biomes/vanilla/terrain.ts:35-92, 154-165` leaves `renderer.shadowMap.enabled` off, `scene.environment` null, and `Ocean` `environment: null` (reflecting only a 2-stop gradient).

## Implementation
- `packages/biomes/src/chunk.ts`: Compute curvature/cavity AO from the existing `[-1..n]` neighbor ring (`L240-325`) and expose it to the shader (attribute or packed channel) to darken gullies and accentuate sunlit ridges.
- `packages/biomes/src/terrain-material.ts`: Add triplanar stratified rock strata and talus scree normal/albedo variation modulated by `slope` and `farDetail` bump strength.
- `example/biomes/vanilla/terrain.ts`: Enable `renderer.shadowMap.enabled = true`, enable shadow casting on near terrain chunks (or local focus shadow frustum), and pass a lightweight generated sky PMREM texture to `scene.environment` and `Ocean`.

## Related
- #79, #83, common #05
