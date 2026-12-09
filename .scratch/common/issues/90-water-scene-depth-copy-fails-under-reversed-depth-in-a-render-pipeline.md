# 90: Water's scene-depth copy fails under reversed depth inside a RenderPipeline

**Status:** needs-triage
**Blocked by:** None (can start immediately).

Found while fixing [common 83](83-other-webgpu-pages-force-logarithmic-depth-and-lose-early-z.md). With
`reversedDepthBuffer`, three r186's `PassNode` gives its render target a float depth texture (`depth32float`), but
the shared `viewportDepthTexture()` copy is `depth24plus`. Any node that reads scene depth through
`viewportDepthTexture()` inside a `RenderPipeline` (bloom) then fails each frame with a
`copyFramebufferToTexture` format mismatch (`depth32float` vs `depth24plus`). Outside a pipeline both are `depth24plus`,
so the copy works.

Readers that still hit it:

- `packages/water/src/material.ts` `createSceneDepth` (Ocean and Rivers refraction, shoreline, absorption)
- `packages/sky/src/clouds.ts` above-cloud composite (`viewportDepthTexture().x`, default off)

`packages/particles/src/system.ts` already avoids it: `attachAdaptiveDepthFormat` / `floatDepthTexture` give the copy
the pass's depth format. The sky's `OrbitalAtmosphere` overlay also hit it; common 83 hides that overlay below the
altitude where its shader discards every fragment, which covers ground views only.

Because of this, every page with water and bloom stays on logarithmic depth on WebGPU, and pays the early-Z loss that
common 79 and 83 measured. `resolveDepthBufferMode` 'auto' encodes it, and so do the comments common 83 put on
`example/weathering/vanilla/weathering.ts` and `example/grass/react/r3f.tsx`. The sky demo has its own note at
`example/sky/vanilla/sky.ts`.

- [ ] Water's scene-depth read (and the sky's above-cloud composite) copies into the pass's depth format on WebGPU,
  the way `particles/src/system.ts` does. Share one helper rather than duplicating it.
- [ ] A water + bloom page renders the same with reversed depth as with logarithmic depth (shoreline, refraction,
  absorption, no console errors)
- [ ] `resolveDepthBufferMode` 'auto' picks reversed depth for water + bloom, and the pages that keep logarithmic depth
  only for this reason switch. Measure them with the paired A/B from common 79.

## Comments

- **2026-12-08** — Filed from common 83. The mismatch showed up as `copyFramebufferToTexture … depth32float
  depth24plus` on `grass/vanilla/corn.html` with reversed depth and bloom, and its source was the sky overlay.
- **2026-12-08** — Confirmed for water: `grass/react/r3f.html` (DemoWorld water + bloom) forced to reversed depth
  logs `THREE.WebGPUBackend: copyFramebufferToTexture: Source and destination formats do not match. depth32float
  depth24plus` every frame. Measuring tip: three r186 reuses the pass descriptor's `timestampWrites` when it resumes
  a render pass after such a copy, so GPU timestamps then cover only the part of the pass after the copy.

