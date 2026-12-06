# 02: Upgrade procedural bird silhouettes, flapping wing normals & feathered slotted wingtips

**What to build:** Sculpt articulated head/neck/beak taper and cambered wings on procedural birds (`packages/fauna/src/bird-species.ts`), rotate `normalLocal` with flapping wing angle & outer-wing phase lag, and add procedural alpha-slotted primary feathers, feather-barb micro-detail, and warm backlit wing translucency (`birds.ts`).

**Priority:** P0
**Photorealism Audit:** `threejs-fauna` (`birds.jpg`, `fauna.ts?world`: 1.5/10)
**Parallel Wave:** Wave 1 (parallel)
**Blocked by:** None (can start immediately; `landing/media/fauna/birds.jpg` recapture runs in Wave 3 `common #30`).
**Status:** ready-for-agent

- [ ] `buildBirdMesh()` (`packages/fauna/src/bird-species.ts`) articulates tapered neck/head/beak silhouettes (`rings: 16, sides: 12`), cambered airfoil wing sections, and feathered tail fans (eliminating origami V/T shapes)
- [ ] `createBirdMaterial()` (`packages/fauna/src/birds.ts:60-62`) rotates `normalLocal` alongside flapping wing vertex animation (with outer primary phase lag) so sun/sky lighting tracks upstrokes & downstrokes
- [ ] Wing shaders include slotted primary feather alpha cutouts, fine feather-barb micro-normal/albedo variation, and warm backlit feather-edge translucency
- [ ] `packages/fauna` bird geometry/material tests (`birds.test.ts`) pass without breaking watertightness or bounds invariants

## Owned Files (Disjoint Scope)
*Renumbered from old `fauna #03` (`landing/media/fauna/birds.jpg` recapture deferred to Wave 3 `common #30`). Do not edit `common.ts`, `fish-material.ts`, `fish-geometry.ts`, `layer.ts`, `example/fauna/vanilla/fauna.ts`, `fauna.test.ts`, or `packages/fauna/src/index.ts` (parallel `fauna #01` runs concurrently).*
- `packages/fauna/src/bird-species.ts`
- `packages/fauna/src/birds.ts`
- `packages/fauna/test/birds.test.ts` (new)

## Visual Defects / Root Cause
- In `landing/media/fauna/birds.jpg`, birds read as origami flat triangles because `buildBirdMesh()` uses low-segment un-cambered slabs and `birds.ts:60-62` flaps vertices vertically without rotating `normalLocal` or feathering primary wingtips.

## Implementation
- `packages/fauna/src/bird-species.ts`: Increase body/wing smoothness (`rings: 16, sides: 12`), add subtle head/beak/neck articulation and airfoil wing camber.
- `packages/fauna/src/birds.ts`: Transform `normalLocal` by flap derivative, add outer-wing phase lag, procedural alpha slotted primaries, feather-barb micro-detail, and backlit edge translucency.

## Related
- fauna #01, common #30 (Wave 3 landing recapture)
