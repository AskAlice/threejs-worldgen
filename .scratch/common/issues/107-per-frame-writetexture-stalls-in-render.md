# 107: Per-frame `writeTexture` stalls inside `renderer.render`

**Status:** ready-for-agent
**Blocked by:** None (can start immediately)

Parent: [common 106](106-every-demo-above-30-fps.md). On heightfield (12 fps), grass `r3f` (3 fps), mpm (5 fps) and gallery (20 fps), 70–95 % of main-thread time is native `GPUQueue.writeTexture`. It's called from three's `_updateBindings → updateTexture → _copyBufferToTexture` under `demo-world.ts:render`. Gallery issues about 63 calls per frame and uploads only 15 MB/s, so each call is stalling rather than copying a lot of data.

Something in the shared demo world marks a DataTexture `needsUpdate` every frame. Suspects: `syncWaterClearMasks`, the water prepass, the ocean FFT maps (water 88), the terrain/heightfield textures and the sky. Each re-upload of a texture that's still in use can stall in Dawn.

## Acceptance

- [ ] Log every texture updated per frame on heightfield.html (name, size, caller), e.g. wrap `texture.needsUpdate` setters
- [ ] Only textures whose data changed are uploaded; static ones once
- [ ] heightfield, gallery and grass r3f: `writeTexture` < 1 ms/frame in the CPU profile; fps re-measured
