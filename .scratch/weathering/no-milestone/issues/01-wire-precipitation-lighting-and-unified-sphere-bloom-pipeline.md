# 01: Wire Precipitation.setLighting() and unified HDR bloom pipeline across plane & sphere weathering

**What to build:** Connect live scene light color/intensity and lightning flashes into `Precipitation.setLighting()` every frame and route `?surface=sphere` in `example/weathering/vanilla/weathering.ts` through the post-processing bloom pipeline so rain/snow shade realistically at night and lightning bolts bloom cleanly.

**Priority:** P0
**Photorealism Audit:** `threejs-weathering` (`weathering.ts`: 5.8/10 overall; ~5.0/10 ground, ~9.0/10 sphere)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `weathering.ts` updates `rain.setLighting(color, intensity)` every frame in both plane and sphere modes, combining sun/sky irradiance with `lightning.flash`
- [ ] Rain streaks and snowflakes dim appropriately at night (`clock.time` midnight) and flash brightly during lightning strikes
- [ ] Both `?surface=plane` and `?surface=sphere` render through the unified bloom `RenderPipeline` when bloom is active (so plasma lightning bolts glow HDR in orbit/sphere views)
- [ ] WebGPU-only compute particle passes degrade cleanly with no fatal shader errors when `?webgl` fallback is requested

## Visual Defects / Root Cause
- `packages/weathering/src/precipitation.ts:254` implements `setLighting(color, intensity)`, but `example/weathering/vanilla/weathering.ts` never calls it, leaving rain and snow stuck at full-bright `#ffffff` even at pitch-black midnight or dark overcast storms.
- `example/weathering/vanilla/weathering.ts:479-480` calls `renderer.render(scene, camera)` directly when `planet === true`, bypassing `pipeline.render()` HDR bloom for lightning bolts and planetary night glows. Also toggling `fire.look.bloom.enabled` in plane mode disables lightning bloom.

## Implementation
- `example/weathering/vanilla/weathering.ts`: Compute active sky/sun/moon/lightning color + intensity per frame and call `rain.setLighting(...)`; extend `pipeline` (`RenderPipeline`) to support both spherical and planar modes cleanly; guard GPU-compute wildfire emission/render passes when `!renderer.backend.isWebGPUBackend` (or provide a non-compute fallback).
- `packages/weathering/src/precipitation.ts`: Ensure `setLighting()` integrates seamlessly with spherical radial rain/snow shaders and add a unit test verifying `setLighting` uniform updates.
