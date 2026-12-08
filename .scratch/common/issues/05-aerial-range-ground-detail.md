# 05: Aerial-range ground detail

**What to build:** At aerial range the ground is bare per-vertex colour because procedural detail fades out 220 m from the camera. A real aerial photograph is full of mid-scale texture — rock striations, sediment fans, snow fields, vegetation patches. Add a detail layer that survives 1–50 km without shimmering, using distance-stable noise or tiling that does not crawl as the camera moves.

**Context:** Detail currently combines five noise lookups gated by a fade that ends at 220 m; the biome colour beneath it is flat between vertices. The demo's default view is 4 km up, so almost none of the existing detail is visible.

**Blocked by:** None (its original blocker was completed and removed).

**Status:** ready-for-agent

- [ ] Ground at 5, 20 and 50 km altitude shows visible mid-scale variation rather than flat colour

## Comments

**2026-11-07** — The browser pass at 2.54 km found land variation present and stable (no crawl), but the **waterline** had a hard white band. That part was the water shader and the seabed jitter, not this detail layer: fixed in `48890aa` (foam AA and sub-pixel dimming) and `9961d72` (far-detail jitter in the seabed depth). This ticket's own 5/20/50 km check is still unverified.
- [x] The detail does not shimmer or crawl in a static frame, nor swim when the camera moves slowly
- [x] Detail is continuous across chunk boundaries with no visible tiling seam
- [x] Near-ground detail from the existing layer is not lost or doubled
- [ ] Frame cost at the default aerial view stays within the demo's budget (measure and record)
- [ ] Typecheck and the terrain demo build pass

- **2026-12-08** — Reconciled against working tree: the far-detail layer is in (`FAR_DETAIL_OCTAVES` 2.4 km/760 m/240 m at `packages/biomes/src/detail.ts:13`, world-anchored and band-limited per octave by pixel footprint at `packages/biomes/src/terrain-material.ts:463-485`, test `octave weight falls smoothly…` at `packages/biomes/test/detail.test.ts:14`, plus the 2.54 km no-crawl browser pass); it is seamless across chunks (`farOffset` modulo period at `packages/biomes/src/terrain.ts:528-533`, test `far detail is continuous across a chunk boundary` at `detail.test.ts:43`); and the mid/far hand-over neither gaps nor doubles (`farBand = midBand.oneMinus()` at `terrain-material.ts:272`, test at `detail.test.ts:78`). Remaining: no 5/20/50 km captures, no recorded frame cost, and typecheck/build were not re-run in this pass.
