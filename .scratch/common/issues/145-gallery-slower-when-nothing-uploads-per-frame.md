# 145: Gallery runs slower when nothing is uploaded per frame (main thread waits in `setIndexBuffer`)

**Status:** needs-triage
**Blocked by:** None (can start immediately)

Parent: [common 106](106-every-demo-above-30-fps.md). Found by [common 107](107-per-frame-writetexture-stalls-in-render.md).
On the worldgen gallery (WebGPU, headless Chrome on the shared NVIDIA machine), the page gets slower once the ocean
stops re-uploading its FFT maps every frame. That happens whenever the ocean's occlusion query finds the sea hidden
(water `Ocean`, `stats.occluded`), which is what 107 wanted.

Measured on 2026-12-13, 5 s per run, load 18–22 on 48 cores:

| gallery | uploads/frame | vsync 60 fps | uncapped rAF | main thread busy |
|---|---|---|---|---|
| FFT on, no occlusion query | ~360 KB | 50.5 fps | 56–67 fps | ~20 ms |
| FFT paused by the occlusion query (shipped) | 0 | 40.3–40.5 fps | 42.5–42.7 fps | ~26 ms |
| FFT stopped and no occlusion query (temporary A/B switch, not committed) | 0 | 40.5 fps | 42.6 fps | ~26 ms |

So it is not the occlusion queries: no uploads at all gives the same frame time. In the CPU profile, the native wait moves
from `GPUQueue.writeTexture` (1.5 s of 5.6 s) to `GPURenderPassEncoder.setIndexBuffer` (2.7 s of 5.6 s), and frames
lock to a steady ~26 ms. heightfield shows the same steady 27.7 ms frames uncapped (40 fps), but it holds 60 fps at
vsync, so only the gallery loses fps in practice.

Suspect: backpressure from Chrome's WebGPU client. The gallery encodes enough commands per frame to fill the client's
transfer buffer, and the renderer then waits for the GPU process. A large `writeTexture` may have flushed the
buffer earlier in the frame and kept the two processes working in parallel. Not confirmed.

## Acceptance

- [ ] Cause found (e.g. a Chrome trace of the GPU process, and draw / `setIndexBuffer` calls per frame on gallery)
- [ ] Gallery holds ≥ 50 fps at vsync with no per-frame uploads, measured with the machine load noted
