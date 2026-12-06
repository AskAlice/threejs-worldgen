# 01: Upgrade MPM Jelly to shaded refractive gelatin FluidSurface, SkyMesh IBL & PBR stage

**What to build:** Replace the unsorted unlit 2D red discs in `example/particles/vanilla/mpm.ts` & `react/mpm-r3f.tsx` with a glossy refractive translucent gelatin `FluidSurface`, add `SkyMesh` + PMREM IBL + shadows + PBR terrain (`mpm-scene.ts`), and implement a self-contained depth-writing lit sphere impostor debug mode for `MPMSolver` inside `packages/particles/src/mpm.ts` (without modifying `system.ts` or `fluid-surface.ts`).

**Priority:** P0
**Photorealism Audit:** `threejs-particles` (`mpm.ts` jelly: 2.0/10)
**Parallel Wave:** Wave 1 (parallel)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `mpm.html` & `mpm-r3f.html` render the jelly body as a continuous, glossy, refractive translucent surface (`FluidSurface` configured for crimson Beer-Lambert absorption, `ior: 1.38`, zero foam) instead of raw flat red sprites (`showParticles` optional debug toggle)
- [ ] `mpm-scene.ts` adds `SkyMesh` + PMREM IBL, `shadowMap` + soft contact/cast shadow beneath the bouncing jelly, and PBR-textured terrain replacing flat vertex colors (giving visible detail when refracted through the gel)
- [ ] Raw `MPMSolver.object` debug mode (`packages/particles/src/mpm.ts:187-194`) configures a self-contained depth-writing analytical sphere impostor material on `this.particles.object` instead of unsorted unlit discs
- [ ] `packages/particles` `mpm.test.ts` and `?check` GPU vs CPU parity check pass

## Owned Files (Disjoint Scope)
*Do not edit `packages/particles/src/system.ts`, `fluid-surface.ts`, `mpm-lava.ts`, `mpm-snow.ts`, or `packages/particles/src/index.ts` (parallel `particles #02–#05` run concurrently).*
- `packages/particles/src/mpm.ts`
- `example/particles/shared/mpm-scene.ts`
- `example/particles/vanilla/mpm.ts`
- `example/particles/react/mpm-r3f.tsx`
- `packages/particles/test/mpm.test.ts`

## Visual Defects / Root Cause
- `example/particles/vanilla/mpm.ts:187-194` renders raw `MPMSolver.object` with `shading: 'unlit'` and `depthWrite: false` 2D circular particles over a solid `#9db8d3` background and flat untextured vertex-colored `buildTerrain()` (`mpm-scene.ts:120-152`) with zero IBL or shadows.

## Implementation
- `example/particles/vanilla/mpm.ts` & `react/mpm-r3f.tsx`: Attach `FluidSurface` tuned for translucent crimson gelatin (preserving `?check` & physics parity), add `SkyMesh` + PMREM IBL + shadows.
- `example/particles/shared/mpm-scene.ts`: Upgrade `buildTerrain()` with micro-normal/roughness PBR detail.
- `packages/particles/src/mpm.ts`: Configure a self-contained depth-writing lit sphere impostor shader/material on `this.particles.object` using `this.particles.buffers.position` when in raw `MPMSolver` debug view (do not modify `system.ts` or `fluid-surface.ts`).

## Related
- particles #02, particles #03, particles #04, particles #05
