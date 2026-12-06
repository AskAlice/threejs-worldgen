# 82: Upgrade octahedral impostors (1024+ atlas, sRGB parity, border dilation, 3-frame blend & weather cutouts)

**What to build:** Eliminate dark halos, brightness mismatch, orbit snapping, and burnt/thinning Swiss-cheese artifacts on distant tree impostors by upgrading `packages/scatter/src/impostor.ts`, `packages/trees/src/layers.ts`, and `packages/trees/src/materials.ts:applyImpostorWeather`.

**Priority:** P1
**Photorealism Audit:** `threejs-scatter` & `threejs-trees` (`scatter.ts`: 5.2/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Impostor bake fixes linear-vs-sRGB target encoding so distant impostor crowns match mesh LOD albedo/brightness seamlessly
- [ ] Atlas resolution defaults to `1024` (`128×128` px per cell), enables mipmaps (`LinearMipmapLinearFilter`), and dilates edge RGB colors into transparent `alpha === 0` texels (eliminating black `clearColor` fringes)
- [ ] `createImpostorMaterial` blends the 3 nearest octahedral grid views (`barycentric` weights) instead of hard `round()` popping during camera orbit
- [ ] `applyImpostorWeather` smoothly modulates foliage coverage rather than binary `alpha` cutouts on linearly filtered `s.mask`, eliminating Swiss-cheese holes and floating horizon speckles under burn/thinning

## Visual Defects / Root Cause
- Low `512` atlas (`64 px/cell`), missing mipmaps, `SRGBColorSpace` vs linear write mismatch darkening impostors relative to mesh LODs, dark `clearColor(0x000000, 0)` bleeding along alpha edges, `round()` octahedral view snapping, and hard alpha thresholding in `applyImpostorWeather()` (`packages/trees/src/materials.ts`) all visibly break LOD continuity (`impostors.jpg`, `burn.jpg`).

## Implementation
- `packages/scatter/src/impostor.ts`: Fix bake color-space conversion, add border RGB dilation + mipmap generation, implement 3-frame barycentric octahedral cell blending, and tighten bounding framing where possible.
- `packages/trees/src/layers.ts` & `example/scatter/vanilla/scatter.ts`: Set default impostor `size` to `1024`.
- `packages/trees/src/materials.ts`: Replace binary `s.mask` cutouts in `applyImpostorWeather` with coverage-preserving alpha modulation.

## Related
- #80, trees #01
