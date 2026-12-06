# 81: Fix scatter default camera crown clipping & WebGL2 impostor vertical orientation parity

**What to build:** Move the default camera in `example/scatter/vanilla/scatter.ts` out of a foreground tree crown to an unobstructed ridge overlook, and make the octahedral impostor Y-flip in `packages/scatter/src/impostor.ts` backend-aware so both WebGPU and WebGL2 fallback (`?webgl`) render distant trees upright.

**Priority:** P0
**Photorealism Audit:** `threejs-scatter` (`scatter.ts`: 5.2/10; `scatter.png`: 7.0/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Opening `example/scatter/vanilla/scatter.html` starts at an elevated, clear ridge overlook (e.g. verified via `scatter.query()` or open elevation) showing foreground trees, mid-ground canopy, and upright distant impostors unobstructed
- [ ] `packages/scatter/src/impostor.ts` inspects backend coordinate orientation (or aligns bake projection vs shader sampling) so both WebGPU and `?webgl` render all impostor instances right-side up with matching sun-angle octahedral cells
- [ ] `packages/scatter` unit tests pass with a regression check for octahedral bake/sample orientation parity

## Visual Defects / Root Cause
- `example/scatter/vanilla/scatter.ts:86-87` places the camera at `(0, hills(0, 30) + 6, 30)`, which lands inside a foreground tree canopy (pixelated bark texels occluding ~85% of the view in `scatter.png`).
- `packages/scatter/src/impostor.ts:372-373` currently applies unconditional `float(1).sub(rawUv.y)` (`isWebGPUBackend`-specific RenderTarget Y convention) without gating for WebGL2 fallback (`?webgl`).

## Implementation
- `example/scatter/vanilla/scatter.ts`: Compute a clear elevated overlook (shifting off occupied disks from `scatter.query()`) framing the valley and distant hills cleanly.
- `packages/scatter/src/impostor.ts`: Gate the UV Y-flip on backend convention (or unify bake projection orientation) so WebGPU and WebGL2 produce identical upright octahedral sprites.

## Related
- #71, #75, #80
