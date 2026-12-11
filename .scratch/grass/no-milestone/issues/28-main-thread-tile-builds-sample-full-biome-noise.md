# 28: Grass tile builds sample full biome noise on the main thread

**Status:** ready-for-agent
**Blocked by:** None (can start immediately)

Parent: [common 106](../../../common/issues/106-every-demo-above-30-fps.md). On `biomes/vanilla/terrain.html` (35 fps, 29 ms JS per frame), `Grass.update → stepWarmup → TileStream.buildTile/generate` takes 4.2 s of each 6 s window. Each blade candidate calls the demo's `terrain(lx, lz)` (`terrain-scene.ts:936`), which runs `world.sampleAt` with the full noise stack (noise3/fbm/ridged/cellular), plus `slopeAt` for 4 more samples. The 4 ms per-frame budget is overrun: warm-up is still running 9 s after load.

Separately, corn and corn-r3f are GPU-bound: 15.2 M triangles per frame, GPU 16.7 ms per frame, 59 fps on a 3070. That will be well under 30 on a laptop.

## Acceptance

- [x] `heightGap` caches tile-centre ground height (was re-sampled every frame for unbuilt tiles)
- [ ] Respect the per-frame build budget (measure inside generate, not per tile)
- [ ] Build tiles from a cached height/slope grid per tile (one sample per grid cell, not per blade) or in a worker
- [ ] terrain.html steady JS < 10 ms/frame after 5 s
- [ ] Corn: cap triangles (fewer segments at distance / lower far density) so GPU < 8 ms at 2.2 MP on the 3070
