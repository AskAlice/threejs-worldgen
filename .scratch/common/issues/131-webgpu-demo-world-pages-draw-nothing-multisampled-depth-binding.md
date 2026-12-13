# 131: WebGPU createDemoWorld pages draw nothing (multisampled depth bound as a plain depth texture)

**Status:** needs-triage
**Blocked by:** None (can start immediately)

Found by the forest gate ([common 110](110-forest-perf-and-shot-gate.md)) on main `34115c1f`/`498239fc`, headless Chrome,
RTX 3070. On WebGPU every frame of `scatter/vanilla/scatter.html`, `scatter/react/scatter-r3f.html` and
`heightfield/vanilla/heightfield.html` logs:

```
THREE.WebGPURenderer: Uncaptured WebGPU GPUValidationError: Sample count (4) of [Texture (unlabeled 1280x720 px,
TextureFormat::Depth24Plus)] doesn't match expectation (multisampled: 0).
 - While validating entries[13] against { binding: 13, visibility: ShaderStage::Fragment, texture: {sampleType: TextureSampleType::Depth, ...
THREE.WebGPURenderer: Uncaptured WebGPU GPUValidationError: [Invalid BindGroup "bindGroup_object"] is invalid due to a previous error.
THREE.WebGPURenderer: Uncaptured WebGPU GPUValidationError: [Invalid CommandBuffer from CommandEncoder "renderContext_1"] is invalid due to a previous error.
```

The render command buffer is rejected, so the canvas never shows the scene: every forest gate WebGPU shot is the same
green frame (`~/.cache/threejs-worldgen-coord/shots/forest-110/baseline/scatter--*--webgpu.jpg`). `?webgl` renders
correctly. The city pages show the same error (a separate session is fixing `city.html` / `city-r3f.html`); this
ticket is for every other `createDemoWorld` page, which probably share the cause: a material samples the
multisampled (antialias) depth attachment as a single-sample depth texture. Suspect the recent reversed-depth / water /
bloom changes (`2bda0dcb`, `e1a9e048`); not bisected.

## Acceptance

- [ ] No validation errors on WebGPU on scatter, scatter-r3f and heightfield (and the other createDemoWorld pages)
- [ ] The forest gate's WebGPU shots show the forest; its WebGPU baseline is re-recorded (`npm run gate:forest -- --backend webgpu --record`)

## Comments

- **2026-12-13** — Filed from common 110. Recorded in `scripts/forest-gate.baseline.json` as `knownErrors` (per page and
  backend) for scatter and scatter-r3f on WebGPU, so the gate stays usable until this is fixed; those WebGPU numbers
  measure a frame that draws nothing. Vanilla scatter shows a flat green frame; scatter-r3f keeps one stale frame (sky
  and a bare horizon) in every view.
- **2026-12-13** — Second variant, the other way round, seen once on scatter-r3f ground under heavy machine load (main
  `ec74dedb`): `Sample count (1) of [Texture (unlabeled 1x1 px, TextureFormat::Depth32Float)] doesn't match expectation
  (multisampled: 1).` A 1×1 single-sample depth texture (likely a placeholder before the real depth target exists) is
  bound where a multisampled one is expected. Not in the gate's `knownErrors`; it fails the gate if it shows up.
