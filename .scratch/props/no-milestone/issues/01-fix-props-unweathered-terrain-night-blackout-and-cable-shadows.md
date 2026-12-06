# 01: Fix props unweathered desert terrain, pitch-black night blackout & dotted cable shadows

**What to build:** Sync terrain weathering (`snow`, `wetness`, `burn`) and `AgXToneMapping` in `example/props/vanilla/props.ts`, illuminate `night = 1` street scenes with warm ground light pools under streetlamps, disable dotted sub-texel shadow casting on thin catenary cables, and lighten cable snow accumulation.

**Priority:** P0
**Photorealism Audit:** `threejs-props` (`props.ts`: 3.4/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `props.html` with `snow = 1`, `wetness = 1`, or `burn > 0` weathers the surrounding ground consistently alongside roads and props (no white snowy props on dry brown dirt)
- [ ] `props.html` with `night = 1` renders warm pooled illumination beneath lit `street-light` placements onto wet/dry asphalt and sidewalks instead of a pitch-black void
- [ ] `cables` in `packages/props/src/props.ts:252-255` keep `castShadow = false` and `segments >= 16` so `rural` and `pylons` scenes have zero dotted dash shadows on the ground
- [ ] Snow on `'cable'` surfaces is attenuated (`snow * 0.25`) so powerlines frost subtly instead of turning chalk white; `packages/props` tests pass

## Visual Defects / Root Cause
- **Unweathered ground (`storm.jpg`):** `example/props/vanilla/props.ts:61-64,248-258` uses plain `MeshStandardNodeMaterial({ vertexColors: true })` without `applyMaterialStatesTo`, and still uses `ACESFilmicToneMapping` (`:31`).
- **Night blackout (`night.jpg`):** `props.ts:252-258` drops sun (`0.02`), hemi (`0.06`), and IBL (`0.03`), while `packages/props/src/materials.ts:138-155` only brightens tiny bulb voxels with zero scene lights or ground pools.
- **Dotted wire shadows (`pylons.jpg`, `rural.jpg`):** `packages/props/src/props.ts:252-255` sets `castShadow = true` on `0.03 m` cables against a `320 m / 2048` shadow map (`~15 cm/texel`), creating dotted lines across terrain; `materials.ts:116-119,156-161` snows 3 cm wires solid white.

## Implementation
- `example/props/vanilla/props.ts`: Switch to `AgXToneMapping`, apply `applyMaterialStatesTo` + procedural soil/grass/pebble micro-texture & bump to terrain synced with `applyWeather()`, and add warm pooled `PointLight`s / instanced soft additive light-pool decals under `street-light` placements scaled by `night * alive`.
- `packages/props/src/props.ts`: Set `castShadow = false` on catenary cables and raise default `cables.segments` from `10` to `16`.
- `packages/props/src/materials.ts`: Attenuate snow accumulation on `'cable'` material IDs.
