# 02: Rebuild fauna world scene (Sky, PBR riverbed, threejs-water, fish shadows, caustics & clip fix)

**What to build:** Upgrade `worldMode()` in `example/fauna/vanilla/fauna.ts` from N64 coarse vertex-colored terrain, matte transparent water sheet, and flat `#9cc4e4` background to `threejs-sky`, PBR textured riverbanks/gravel (`WorldTerrain`), `threejs-water`, fish shadow casting, underwater optics/caustics, and clamp underwater clipping to fix the `fish-close.jpg` bottom black bar.

**Priority:** P0
**Photorealism Audit:** `threejs-fauna` (`fauna.ts?world`: 1.5/10)
**Blocked by:** #01
**Status:** ready-for-agent

- [ ] `fauna.html?world` replaces `#9cc4e4` backdrop, coarse `3.2 m/vert` terrain, and unlit `opacity: 0.35` water quad with `threejs-sky` + PMREM IBL + haze, PBR riverbed gravel/sand & grassy banks (`WorldTerrain`), and refractive `threejs-water`
- [ ] `renderer.shadowMap.enabled = true` and fish schools near the camera cast crisp shadows onto the sandy riverbed alongside animated underwater caustics and Beer-Lambert depth fog below the waterplane
- [ ] Underwater close-up camera paths clamp safely inside enclosed underwater fog/terrain bounds — completely eliminating the solid black bottom viewport strip seen in `landing/media/fauna/fish-close.jpg`
- [ ] `packages/fauna` tests, `prove-fauna`, and headless browser captures pass with zero console errors

## Visual Defects / Root Cause
- `example/fauna/vanilla/fauna.ts:71-154` uses flat `#9cc4e4` sky, hard-threshold coarse `3.2 m/vert` `buildTerrain()`, unlit `MeshBasicNodeMaterial` sea sheet (`opacity: 0.35`), disabled shadows (`layer.ts:97`), zero underwater turbidity/caustics, and permits cameras near/under coarse terrain skirts creating the black bottom bar (`fish-close.jpg`).

## Implementation
- `example/fauna/vanilla/fauna.ts` (`worldMode()`, `buildTerrain()`): Wire `Sky` + IBL + horizon fog, PBR gravel/sand/bank terrain (`WorldTerrain`), `threejs-water` rivers/sea, `shadowMap` + `fish.castShadow`, underwater Beer-Lambert volume fog + caustic projection below water level, and safer camera ground clearance.
- `packages/fauna/src/layer.ts`: Ensure `castShadow` option exposes cleanly per layer/school.
