# 88: CPU FFT ocean costs every page every frame

**Status:** ready-for-agent
**Blocked by:** None (can start immediately)

Parent: [common 106](../../../common/issues/106-every-demo-above-30-fps.md). `Ocean` with `waveModel: 'fft'` runs inverse FFTs on the main thread every frame (`packages/water/src/fft.ts` `update`/`line`/`downsample`). Cost: 3–6 ms of JS per frame on a fast desktop, and more on laptops. It also uploads 50–100 MB/s of float textures (~63 `writeTexture` calls per frame). This happens on every demo-world page, even when the ocean is out of view: ragdoll's camera sits 2 m above the ground, inland. On ragdoll this is half the frame's JS.

## Acceptance

- [ ] Skip `fft.update` + upload when the ocean is not visible (frustum/horizon) or far below the camera's view
- [ ] Update at most every other frame (or a fixed 30 Hz) without visible stepping; or move the FFT to a WebGPU compute pass (WebGL fallback keeps CPU)
- [ ] Ragdoll steady JS/frame drops by ≥ 3 ms; water page keeps its look (before/after capture)
