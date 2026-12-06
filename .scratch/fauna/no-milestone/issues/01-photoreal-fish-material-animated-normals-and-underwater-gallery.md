# 01: Upgrade fish material with scales, wet clearcoat, translucent rayed fins, animated normals & underwater gallery

**What to build:** Give procedural fish in `packages/fauna/` realistic overlapping scale bump normals, wet clearcoat, corneal eyes, translucent rayed fins, and deformed swimming normals (`common.ts`), and upgrade the `gallery()` stage in `example/fauna/vanilla/fauna.ts` with `AgXToneMapping`, underwater PMREM IBL, depth fog, caustics, and marine snow.

**Priority:** P0
**Photorealism Audit:** `threejs-fauna` (Fish Gallery `fauna.ts`: 2.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `deformBeforeInstancing()` in `packages/fauna/src/common.ts:172-179` rotates `normalLocal` consistently using `dx/dz` derivatives of `wave + bend` so specular highlights ripple accurately as fish swim
- [ ] `createFishMaterial()` evaluates overlapping procedural scale normal bumps, wet mucus `clearcoat`/`clearcoatRoughness`, operculum crease + lateral line, spherical corneal eye normal dome (`roughness: 0.04`), scale-warped markings, and translucent rayed fins (`opacityNode` / edge taper + backlit scatter)
- [ ] `DEFAULT_FISH_DETAIL` (`fish-geometry.ts`) adds clean snout/jaw/eye silhouette fidelity without breaking watertightness tests
- [ ] `example/fauna/vanilla/fauna.ts` `gallery()` renders with `AgXToneMapping`, underwater PMREM IBL (fixing black metallic silvery fish), vertical blue-cyan Beer-Lambert depth gradient/fog, animated caustics, and marine snow; `packages/fauna` tests pass

## Visual Defects / Root Cause
- Fish in `landing/media/fauna/{hero,gallery}.jpg` look like smooth matte plastic toys floating in a solid `#1d4a5e` void because `createFishMaterial` lacks scale bump, clearcoat, translucency on fins, and corneal eyes; `common.ts:172-179` deforms `positionLocal` without transforming `normalLocal`; and `fauna.ts` has no `scene.environment` IBL for silvery species.

## Implementation
- `packages/fauna/src/common.ts`: Transform `normalLocal` in `deformBeforeInstancing()`.
- `packages/fauna/src/fish-material.ts` & `fish-geometry.ts`: Add procedural scale bump, clearcoat, eye cornea, operculum/lateral line, translucent rayed fin shading, and refined head proportions (`rings: 28, sides: 16, finColumns: 10`).
- `example/fauna/vanilla/fauna.ts` (`gallery()`): Add `AgXToneMapping`, underwater PMREM IBL, depth gradient/Beer-Lambert fog, projected caustics, and suspended particles.
