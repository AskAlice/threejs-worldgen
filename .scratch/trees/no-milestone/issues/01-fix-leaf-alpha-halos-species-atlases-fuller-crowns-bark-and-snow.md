# 01: Fix leaf alpha halos over water, upgrade species leaf atlases, crown density, bark fissures & granular snow

**What to build:** Remove jagged white/grey `alphaTest` fringes on tree silhouettes (`packages/trees/src/materials.ts:364`), upgrade `drawLeafImage` (`leaf-texture.ts`) to 512px species-specific foliage morphologies with normal/roughness/thickness maps, boost broadleaf canopy fullness (`birch`/`oak`/`beech`), sharpen bark relief, and localize snow onto upper leaf ridges.

**Priority:** P1
**Photorealism Audit:** `threejs-trees` & `weathering-plane` (`scatter.ts`: 5.2/10; `weathering-plane.png`: 6.0/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Tree silhouettes against bright water/sky (`weathering-plane.png`, `scatter.png`) have zero white/light-grey border halo fringes (`dilate` border RGB into transparent texels + `alphaToCoverage` / crisp mip-preserving cutoff)
- [ ] `leaf-texture.ts` generates `512×512` species-differentiated leaf sprays (lobed oak/maple, dense birch/beech, layered conifer boughs) with companion normal + roughness/thickness data textures
- [ ] `createLeafMaterial` blends per-leaf normal relief with spherical crown normals and warm yellow-green SSS; `createBarkMaterial` adds sharper fissured roughness/normal detail and basal moss
- [ ] `weathered()` localizes clumped, sparkling snow onto upper card ridges instead of turning whole leaf cards solid flat white; `packages/trees` tests pass

## Visual Defects / Root Cause
- **Leaf alpha halos (`weathering-plane.png`):** Transparent padding around leaf alpha cards carries light background RGB that bleeds into mipmaps and creates a visible light-grey border against dark lake reflections under `alphaTest = 0.5` (`packages/trees/src/materials.ts:364`).
- **Single flat card & skeletal crowns:** Every broadleaf tree shares one 256px 8-leaflet greyscale SDF (`leaf-texture.ts`), birch crowns are sparse, bark appears blurry up close, and snow turns entire foliage cards flat white.

## Implementation
- `packages/trees/src/leaf-texture.ts`: Expand to `512×512` species-morphological sprays + companion normal/thickness maps; dilate opaque leaf RGB outward into `alpha === 0` pixels cleanly.
- `packages/trees/src/materials.ts`: Enable `alphaToCoverage` (or clean premultiplied/dilated cutoff), blend per-leaf normals + warm chlorophyll SSS, sharpen bark fissures + moss base, and restrict snow accumulation to upper card ridges + granular sparkle.
- `packages/trees/src/species.ts` & `leaves.ts`: Raise leaf cluster fullness on `birch`, `oak`, and `beech`.

## Related
- scatter #80, scatter #82
