# 02: Photorealistic corn tassels, stalk internodes, parallel leaf venation, canopy bump & detailed tractor

**What to build:** Upgrade `threejs-grass` Corn (`packages/grass/src/corn.ts`, `corn-material.ts`) to eliminate the sharp green-to-tan `STALK_TOP` cut via a flag-leaf collar + feathery drooping panicle tassels, add stalk nodes, parallel leaf veins + warm `0.55` translucency, canopy row bump normals, and replace the 3-box/4-cylinder tractor in `example/grass/shared/corn-shared.ts`.

**Priority:** P1
**Photorealism Audit:** `threejs-grass` (`corn.ts`: 3.5/10)
**Parallel Wave:** Wave 1 (parallel)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Close-up corn (`?view=2`) shows smooth stalk-to-tassel color transition through an upper flag-leaf sheath/collar and feathery drooping alpha-textured spikelet panicles instead of bare flat Y-sticks (`createCornGeometry`, `d === 0`)
- [ ] Corn stalks show swollen internode rings and overlapping sheaths; corn leaves display parallel veins, distinct upper cuticle (`~0.35`) vs matte underside (`~0.75`) roughness, frayed tips, organic margin ruffling (`~0.018 m`), seeded lean, and warm `~0.55` yellow-green translucency
- [ ] Distant `createCanopyMaterial` (`?view=20`, `?view=200`) computes row-ridge + leaf-streak normal perturbation under raking sunlight
- [ ] `example/grass/shared/corn-shared.ts` `createTractor()` is replaced by a detailed tractor model (`threejs-vehicles` or beveled/textured cab, hood, exhaust, treaded wheels); `packages/grass` corn tests pass

## Owned Files (Disjoint Scope)
*Renumbered from old `grass #03`. Do not edit `material.ts`, `grass-settings.ts`, `presets.ts`, `lod-density.test.ts`, `example/shared/shared.ts`, or `packages/grass/src/index.ts` (parallel `grass #01` and `common #28` run concurrently).*
- `packages/grass/src/corn.ts`
- `packages/grass/src/corn-material.ts`
- `example/grass/shared/corn-shared.ts`
- `packages/grass/test/corn.test.ts`

## Visual Defects / Root Cause
- `packages/grass/src/corn.ts` & `corn-material.ts` produce smooth green PVC stalks cut horizontally into tan sticks at `STALK_TOP = 2.05`, untextured leaves with `0.15` translucency and `0.006` wave amplitude, smooth flat `createCanopyMaterial`, and `example/grass/shared/corn-shared.ts` drives a placeholder 3-box + 4-cylinder tractor.

## Implementation
- `packages/grass/src/corn.ts` & `corn-material.ts`: Sculpt stalk internodes + flag-leaf collar; generate CPU alpha panicle tassel texture + parallel leaf-vein normal/roughness/albedo; blend `STALK_TOP` color smoothly; raise leaf wave (`0.018 m`), static seed lean, dry tip weathering, and `0.55` warm yellow-green SSS; add procedural row-ridge bump to `createCanopyMaterial`.
- `example/grass/shared/corn-shared.ts`: Replace `createTractor()` primitives with a detailed tractor mesh/model.

## Related
- common #28, grass #01
