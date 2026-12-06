# 01: Eliminate mid-distance grass LOD peppering, pitch-black root voids & serrated billboard combs

**What to build:** Fix the 25–120 m dark LOD peppering seam (`packages/grass/src/material.ts`, `grass-settings.ts`), replace pitch-black root voids (`#000`) with warm thatch/soil in `example/shared/shared.ts`, add normal-mapped gravel dirt paths, and replace jagged billboard cutouts with curved alpha-to-coverage grass tufts.

**Priority:** P1
**Photorealism Audit:** `threejs-grass` (meadow: 4.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Mid-distance grass transitions (`25–120 m`) blend smoothly from foreground blades to micro-textured meadow ground with no dark dot peppering band or horizontal stipple stripes
- [ ] Dense lawn presets (`bermudaGrass`, `zoysiaGrass`, `buffaloGrass`, `tall-grass.jpg` angles) retain warm dry thatch & dark soil bounce lighting at roots rather than `#000` black voids
- [ ] Dirt path borders (`grass-map.jpg`) show micro-bumped gravel/ruts and short transition grass rather than blurry airbrushed edges; billboard LOD (`billboards.jpg`) renders natural curved alpha-to-coverage tufts
- [ ] `packages/grass` tests and `prove-grass` pass

## Visual Defects / Root Cause
- `packages/grass/src/material.ts`: Mid-far LOD blades retain aggressive `widthCompensation` and `0.7` root AO while thinning out, creating dark pepper dots over smooth hills; billboard mode cuts 17 rigid vertical comb spikes with hard `Discard`.
- `example/shared/shared.ts:createGroundMaterial`: Darkens `under` ground to near-black `0.65 * baseColor` and renders smooth untextured dirt paths and distant sinusoidal hills.

## Implementation
- `packages/grass/src/material.ts` & `grass-settings.ts`: Ramp far root AO smoothly to `1.0`, cap `widthCompensation` (`<= 3.0`), taper LOD 2–3 height/contrast smoothly into matching terrain color, tune `DEFAULTS.lods` radii, and upgrade billboard tufts to staggered curved multi-blade silhouettes with `fwidth`/alpha-to-coverage softening.
- `example/shared/shared.ts`: Replace near-black `under` with warm dry-thatch/soil tint and add normal/roughness micro-detail to distant hills and dirt path borders.

## Related
- common #28
