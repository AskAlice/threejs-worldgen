# 03: Upgrade procedural bird silhouettes, flapping wing normals & feathered slotted wingtips

**What to build:** Sculpt articulated head/neck/beak taper and cambered wings on procedural birds (`packages/fauna/src/bird-species.ts`), rotate `normalLocal` with flapping wing angle & outer-wing phase lag, and add procedural alpha-slotted primary feathers, feather-barb micro-detail, and warm backlit wing translucency (`birds.ts`).

**Priority:** P0
**Photorealism Audit:** `threejs-fauna` (`birds.jpg`, `fauna.ts?world`: 1.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `buildBirdMesh()` (`packages/fauna/src/bird-species.ts`) articulates tapered neck/head/beak silhouettes (`rings: 16, sides: 12`), cambered airfoil wing sections, and feathered tail fans (eliminating origami V/T shapes)
- [ ] `createBirdMaterial()` (`packages/fauna/src/birds.ts:60-62`) rotates `normalLocal` alongside flapping wing vertex animation (with outer primary phase lag) so sun/sky lighting tracks upstrokes & downstrokes
- [ ] Wing shaders include slotted primary feather alpha cutouts, fine feather-barb micro-normal/albedo variation, and warm backlit feather-edge translucency
- [ ] `packages/fauna` geometry, watertightness/bound tests, and browser flock captures pass

## Visual Defects / Root Cause
- In `landing/media/fauna/birds.jpg`, birds read as origami flat triangles because `buildBirdMesh()` uses low-segment un-cambered slabs and `birds.ts:60-62` flaps vertices vertically without rotating `normalLocal` or feathering primary wingtips.

## Implementation
- `packages/fauna/src/bird-species.ts`: Increase body/wing smoothness (`rings: 16, sides: 12`), add subtle head/beak/neck articulation and airfoil wing camber.
- `packages/fauna/src/birds.ts`: Transform `normalLocal` by flap derivative, add outer-wing phase lag, procedural alpha slotted primaries, feather-barb micro-detail, and backlit edge translucency.
