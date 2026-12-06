# 01: Fix grass mid-distance LOD peppering & billboard combs, and upgrade blade micro-shading, translucency & species palettes

**What to build:** Eliminate the 25–120 m dark LOD peppering seam (`packages/grass/src/material.ts`, `grass-settings.ts`), replace jagged 17-spike billboard cutouts with staggered curved alpha-to-coverage grass tufts, replace hard `sign(uv.x - 0.5)` creases with soft curved midrib normals, add longitudinal vein albedo/roughness variation, warm yellow-green chlorophyll translucency + wrap lighting, seeded ~12% dry straw blades, and recalibrate the 8 species presets in `presets.ts`.

**Priority:** P1
**Photorealism Audit:** `threejs-grass` (meadow: 4.5/10)
**Parallel Wave:** Wave 1 (parallel)
**Blocked by:** None (can start immediately; shared ground/thatch fixes in `example/shared/shared.ts` run concurrently in `common #28`).
**Status:** ready-for-agent

- [ ] Mid-distance grass transitions (`25–120 m`) blend smoothly from foreground blades to meadow ground with zero dark dot peppering band or horizontal stipple stripes; billboard LOD (`billboards.jpg`) renders natural curved alpha-to-coverage tufts
- [ ] Close-up grass blades (`tall-grass.jpg` angle) show subtle curved midribs (no hard `sign(uv.x - 0.5)` crease), longitudinal vein detail in albedo and `roughnessNode` (`~0.35–0.65`), and ~10–15% dry/senescent straw blades
- [ ] Backlit blades glow with warm yellow-green chlorophyll translucency (`pow(..., 2.5)` + soft wrap diffuse) instead of cold pale plastic highlights
- [ ] All 8 real-species presets (`kentuckyBluegrass`, `fineFescue`, `stAugustineGrass`, etc. in `packages/grass/src/presets.ts`) read naturally without cyan/teal Astroturf hues or white grazing washout; `packages/grass` tests (`lod-density.test.ts`) & `check:options` pass

## Owned Files (Disjoint Scope)
*Consolidated from old `grass #01` (package parts) + `grass #02` (`example/shared/shared.ts` warm thatch & dirt path ground fixes moved to `common #28`). Do not edit `corn*.ts`, `example/grass/**`, `example/shared/shared.ts`, or `packages/grass/src/index.ts` (parallel `grass #02` and `common #28` run concurrently).*
- `packages/grass/src/material.ts`
- `packages/grass/src/grass-settings.ts`
- `packages/grass/src/presets.ts`
- `packages/grass/test/lod-density.test.ts`

## Visual Defects / Root Cause
- **Mid-distance peppering & jagged billboards (`material.ts`, `grass-settings.ts`):** Mid-far LOD blades retain aggressive `widthCompensation` and `0.7` root AO while thinning out, creating dark pepper dots over smooth hills; billboard mode cuts 17 rigid vertical comb spikes with hard `Discard`.
- **Plastic blades & Astroturf presets (`material.ts`, `presets.ts`):** `bladeNormal` computes a hard step crease via `sign(uv().x.sub(0.5))` with flat uniform blade color/roughness and narrow cold translucency; `kentuckyBluegrass` and `fineFescue` skew cyan/teal while `stAugustineGrass` blows out white at grazing angles.

## Implementation
- `packages/grass/src/material.ts` & `grass-settings.ts`: Ramp far root AO smoothly to `1.0`, cap `widthCompensation` (`<= 3.0`), taper LOD 2–3 height/contrast smoothly into terrain color, tune `DEFAULTS.lods` radii, upgrade billboard tufts to staggered curved multi-blade silhouettes with `fwidth`/alpha-to-coverage softening, replace `sign(uv.x - 0.5)` with `smoothstep`/clamped fold, modulate albedo + `roughnessNode` (`~0.35–0.65`) along `uv.x` veins, warm `translucency` (`vec3(1.4, 1.35, 0.45)`) + soft wrap diffuse, and mix ~12% dry yellow-tan blades from `seed`.
- `packages/grass/src/presets.ts`: De-teal `kentuckyBluegrass`/`fineFescue` and calibrate `stAugustineGrass` width/roughness.

## Related
- common #28 (`example/shared/shared.ts` warm thatch/soil & dirt path micro-detail), grass #02
