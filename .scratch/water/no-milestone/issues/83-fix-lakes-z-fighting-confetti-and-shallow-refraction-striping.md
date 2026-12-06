# 83: Fix Lakes basin Z-fighting confetti & shallow coastal refraction striping

**What to build:** Eliminate white/green scanline Z-fighting in `Lakes` basin meshes and fix coarse blocky surf / diagonal cyan depth-refraction stripes in shallow coastal water (`planet-coast` / `water.ts`).

**Priority:** P0
**Photorealism Audit:** `threejs-water` (4.0/10) & `threejs-biomes` (`planet-coast`: 6.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Hydrology lakes in `water.html` render contiguous translucent water with zero white/green scanline Z-fighting against the bed
- [ ] Close-up coastal water (`terrain.html?view=coast`) renders smooth turquoise depth absorption gradients with zero coarse foreground pixel blocks or diagonal cyan zebra striping
- [ ] Unit test verifies interior lake cells maintain positive basin clearance below `lake.level`
- [ ] `threejs-water` tests, typecheck, and browser QA pass

## Visual Defects / Root Cause
- **Lake Z-fighting (`lakes.jpg`):** `packages/water/src/lakes.ts:305-360` and `example/water/vanilla/water.ts:339-373` generate dilated flat `8 m` lake quads that collide and coplanar-fight with `8.33 m` terrain triangles above `lake.level`.
- **Shallow coastal striping (`planet-coast.png`):** When shallow seabed geometry (`depth < 1.5 m`) is still streaming coarse LOD triangles (`depth 8–10`) or sampled via half-res `WaterPrepass` (`resolutionScale: 0.5`), `viewportSharedTexture(refractedUv)` paired with pixel `ownZ` absorption produces coarse surf blocks and diagonal alternating cyan stripes.

## Implementation
- `packages/water/src/lakes.ts` & `packages/water/src/hydrology.ts`: Depress interior lakebed terrain modifiers slightly below `lake.level` (e.g. `>= 0.15 m` in basin interior) and prevent dilated lake quads from extending onto rising dry banks above `lake.level + 0.05`.
- `packages/water/src/material.ts:885-907`: Attenuate/taper `refraction` offset smoothly toward zero as vertical `depth -> 0` (e.g. `smoothstep(0.05, 1.2, depth)`) and damp `vWaveH`/coarse normal refraction jitter in ultra-shallow water so refracted pixels don't step across faceted beds.
- `example/biomes/vanilla/terrain.ts`: Evaluate `WaterPrepass` `resolutionScale` (or higher build budget on coast presets) so coastal seabed meshes refine cleanly.

## Related
- #81, common #22
