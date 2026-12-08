# 74: Research: streaming and build budget for forests and the settlement network

**Map:** [Forests from ground to orbit](../map.md)

**Type:** research (AFK)

**Status:** claimed (coordinator session, research helper, 2026-12-08)

**Blocked by:** None (can start immediately).

## Question

How do the decided forest tiers (T0 mesh to T3 thinned impostors, `.scratch/common/research/forest-lod.md`), the cover field (with its creek, corridor and land-use terms: common 67, 68, 69, 72, 73) and the settlement network beyond its 24 km population disc stream on infinite worlds and planets within the perf floor (60 fps WebGPU / 30 fps WebGL2 on the reference GPU)? The forest research named CPU streaming, not GPU triangles, as the binding risk: scatter re-sorts and re-uploads every instance on each 1 m camera move, placement runs on the main thread, nothing is frustum culled. Survey and measure: worker placement, tile sizes per tier, incremental instance buffers, GPU culling with indirect draws on WebGPU versus CPU culling on WebGL2, cover-field caching, and how `generatePopulation` / `generateNetworks` can run tile-wise with deterministic seams. Recommend a budget split (ms per frame, MB) and an architecture.

## Acceptance

- [ ] Summary in `.scratch/common/research/forest-streaming.md` with measurements on the current code and sources
- [ ] A recommended streaming architecture and per-frame budget, and what it needs from scatter, trees, biomes and city
- [ ] A one-line gist added to the map's Decisions so far

## Comments

- **2026-12-08** — Graduated from the map's "Streaming and build budget" fog once the tier chain (64) and network streaming (68) were decided.
