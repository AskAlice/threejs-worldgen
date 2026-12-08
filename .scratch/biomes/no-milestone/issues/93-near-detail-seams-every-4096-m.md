# 93: Near and mid terrain detail is cut along straight lines every 4096 m

**Status:** needs-triage

**Blocked by:** None (can start immediately).

`WorldTerrain` builds the near and mid detail coordinate (`pRaw` in `packages/biomes/src/terrain-material.ts`) as
vertex-local position + `userData.detailOffset`, the chunk centre modulo `DETAIL_PERIOD = 4096`
(`packages/biomes/src/terrain.ts`). The noise it feeds (`mx_noise_float`: mid band meso/coarse/fine/grain/clump/tuft,
patches, rock grain, hill-break bump, strata and clasts) is not periodic, so where a chunk centre crosses a multiple of
4096 m (every root-tile edge on a plane, the planes x/y/z = k × 4096 on a planet) neighbouring chunks sample a field
shifted by 4096 m and the texture is cut along a straight line. The far band had the same bug through the origin
(biomes 90). Centring the wrap only moves these lines by 2 km, and a much larger period costs float32 precision for
the fine octaves (8 cm sparkle, 19 cm clasts) and the detail textures, so this needs a design choice: periodic noise
(frequencies chosen so 4096 × f is an integer, lattice hashed modulo that), a cross-fade in a band either side of
each wrap line, or a two-part (integer + fraction) coordinate per octave.

Seen on `biomes/vanilla/terrain.html?surface=plane&clean&distance=120&azimuth=3.74&elevation=0.6` (WebGPU): two
perpendicular straight cuts through the grass blotches meeting at the plane origin. Visible up to about 1 km; past
that the mid band has faded and the far band takes over.

- [ ] No straight detail cut at a 4096 m line on the plane at 120 m, 400 m and 1 km in a before/after capture
- [ ] Fine near octaves (sparkle, clasts, detail textures) keep their resolution
- [ ] A test pins the coordinate continuity across a wrap line

## Comments

- **2026-12-08** — Found while fixing biomes 90 (far-detail seam through the origin). Close shot:
  `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-bbd67234-3a409e69564eb820/96e9edfb-4367-470a-81c0-dc5be5fc5ad2/scratchpad/shots/w3b-biomes/90-expA/biomes__vanilla__terrain.html?surface=plane&clean&distance=120&azimuth=3.74&elevation=0.6.jpg`
  (the cuts run from the upper left and from the centre down-left, through the focus).
