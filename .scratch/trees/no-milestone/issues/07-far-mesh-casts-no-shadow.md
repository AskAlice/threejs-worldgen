# 07: Far mesh (T1) casts no shadow, so tree shadows fade out at 32–40 m

**Status:** in-progress

**Blocked by:** None (can start immediately). Found while verifying common 114.

`createVegetationLayers` gives the far mesh level `castShadow: false` (`packages/trees/src/layers.ts`, the `lods[1]`
entry), as the old simplified T1 did. Since [common 114](../../../common/issues/114-far-mesh-and-crossfade.md) the full
mesh ends at 40 m, not 75 m (world) or 45 m (gallery), so a tree loses its shadow from 40 m on. The crossfade also fades
the shadow, because the shadow pass uses the same dither mask, so it does not pop. But a large tree's shadow on open
ground visibly thins and disappears as the camera backs away.

Evidence: a fixed-camera sweep of the T0 switch distance on `world.html` (WebGPU, crossfade 8 m), in
`~/.cache/threejs-worldgen-coord/shots/forest-114/sweep-world-webgpu-xf8/`. The ground in the shadow of a big oak on the
right brightens from 62 to 98 (8-bit mean) over the 8 m band, frames 64–104. Before 114 that shadow lasted to 75 m.

The spec ([common 109](../../../common/issues/109-spec-forests-from-ground-to-orbit.md), open decision 92) rules out
shadow casting beyond the near cascade for impostors (T2/T3). It says nothing about T1.

- [ ] Decide whether T1 casts shadows within the shadow camera's range (≤ 3k triangles each), or whether shadowless
      trees past 40 m are accepted
- [ ] If it casts: measure the shadow pass cost on `world.html` and the forest gate (`npm run gate:forest`) and keep
      the gate passing
- [ ] Before/after shots of a lone tree's shadow at 30, 45 and 80 m

## Comments

- **2026-12-13** — Triaged by the forest coordinator. Default decision for box 1: T1 casts shadows inside the
  shadow camera's range, kept only if the shadow pass stays inside the forest budget and `npm run gate:forest` passes;
  otherwise shadowless trees past 40 m are accepted and the reason recorded here. Impostors (T2/T3) stay shadowless
  per common 109. Paired with [common 137](../../../common/issues/137-far-flora-impostors-read-fuller-than-their-meshes.md)
  in one delegated agent.
