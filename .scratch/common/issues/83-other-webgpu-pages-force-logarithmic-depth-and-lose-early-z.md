# 83: Other WebGPU pages force logarithmic depth and lose early-Z

**Status:** needs-triage
**Blocked by:** None (can start immediately).

Found while fixing [common 79](79-gallery-and-world-pages-cost-2x-gpu-on-webgpu.md). With
`logarithmicDepthBuffer`, three's `NodeMaterial.setupDepth` writes `frag_depth` for every material, the shadow
pass included. That disables early-Z, so every overdrawn fragment runs its full shader. On `world.html?view=forest`
it cost 33.3 → 16.7 ms per frame (30 → 60 fps capped). Common 79 moved the gallery and world pages to reversed
float depth.

These pages still ask for logarithmic depth on WebGPU (WebGL gets standard depth, so the cost is WebGPU-only):

- `example/grass/vanilla/corn.ts`, `example/grass/react/corn-r3f.tsx`, `example/grass/react/r3f.tsx`
- `example/particles/vanilla/{particles,mpm,mpm-snow,mpm-water}.ts` and the matching `particles/react/*-r3f.tsx`
  pages, through `particles/shared/webgpu-ready.ts` and `shared/r3f-shared.tsx`

The particle and MPM composites decode scene depth themselves (`packages/particles/src/{system,fluid-surface,
mpm,mpm-lava}.ts`, `example/particles/shared/mpm-scene.ts`). Some reversed-depth branches there are known to be
wrong (photorealism report items on `FluidSurface.sceneZAt` and `MPMLava`), so each page needs its depth path
checked before it switches.

- [ ] Measure each page's GPU ms with logarithmic vs reversed depth on WebGPU (paired A/B, median of 3)
- [ ] Switch the pages where reversed depth renders the same (water, particle soft edges, MPM composites unchanged)
- [ ] For pages that must keep logarithmic depth, record why next to the option

## Comments

- **2026-12-08** — Filed from common 79. Harness: the paired GPU-timestamp A/B described there.
