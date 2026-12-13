# 61: City demos run out of GPU memory after about a minute

**Status:** needs-triage
**Blocked by:** None (can start immediately).

Found while verifying [common 131](../../../common/issues/131-webgpu-demo-world-pages-draw-nothing-multisampled-depth-binding.md)
(headless WebGPU, RTX 3070 8 GB, after `270c37be`). Once the multisampled-depth errors were gone, both
`city/vanilla/city.html` and `city/react/city-r3f.html` hit `VK_ERROR_OUT_OF_DEVICE_MEMORY` about 60 s after load
with the camera standing still. Other demo-world pages (scatter, heightfield, world, water, sky) ran for 30 s+ without
it, so something city-specific allocates GPU memory every frame or keeps re-creating resources (suspects: GD module
building textures/geometry re-created on re-placement, network ribbon/pylon rebuilds from common 122, per-frame render
targets). Not yet measured on WebGL2.

## Acceptance

- [ ] Both city pages run 5 minutes on WebGPU with flat GPU memory (record `renderer.info.memory` and the gate's GPU MB
      every 10 s) and no device-lost / out-of-memory errors
- [ ] The leaking allocation is named (file:line) and freed or reused; a test or scripted check guards it
- [ ] `?webgl` checked the same way

## Comments

- **2026-12-13** — Filed by the forest coordinator from the common 131 fix report (noted there on main; no ticket existed).
