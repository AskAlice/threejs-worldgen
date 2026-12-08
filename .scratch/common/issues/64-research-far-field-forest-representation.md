# 64: Research: how to render forests from ground to orbit

**Map:** [Forests from ground to orbit](../map.md)

**Type:** research (AFK)

**Status:** ready-for-agent

**Blocked by:** None (can start immediately).

## Question

Which tier chain (near mesh → simplified mesh → per-tree impostor → stand/clump impostor → canopy shading in the terrain material → planet albedo) renders wooded hillsides from the ground out to orbit within 60 fps WebGPU / 30 fps WebGL2 in three.js (TSL, WebGPU + WebGL2 backends)? Survey how shipped engines do it (Microsoft Flight Simulator 2020/2024, Outerra, Horizon/Decima, Ghost Recon Wildlands, UE5 Nanite foliage + HLOD, SpeedTree, hierarchical/octahedral impostors, canopy height-field parallax), then map each technique onto what packages/scatter, packages/trees and packages/biomes already have (layers.ts LOD scaling, impostor.ts octahedral atlas, terrain-material.ts ground mix, planet-maps.ts).

## Acceptance

- [ ] A summary in `.scratch/common/research/forest-lod.md` covering at least 6 engines/techniques with sources, costs and fit for three.js WebGPU + WebGL2
- [ ] A recommended tier chain with switch distances, draw-call/instance/triangle estimates and what each tier needs from the existing packages
- [ ] Open risks listed (streaming, popping, lighting continuity, WebGL2 limits)

## Comments

- **2026-12-08** — Charted by `/wayfinder` from Alice's forest request (common 63).
