# 43: WFC photorealism and stitching pass

**What to build:** Once 41 (Blender tileset) and 42 (TS package) are done, wire them together and raise the quality:
- load the real Blender tileset in the package demo;
- fix every visible seam between adjacent tiles: geometry gaps and overlaps, normal discontinuities (shared border
  normals), UV and texture continuity across tile borders (world-aligned or border-matched UVs), material
  consistency;
- add trim, corner and transition tiles where stitching shows;
- break up repetition: tile variants with weights, per-building material variants (KHR_materials_variants);
- tune solver weights and constraints so generated buildings read as plausible architecture (no floating pieces, a
  ground floor on the ground, roofs closed).

Compare renders from Blender and screenshots from three.js against the photorealism bar in ticket 28. Only
GLB-retainable asset changes.

**Blocked by:** 41 (done), 42 (done), 45, 46

**Status:** in-progress

## Acceptance

- [ ] The demo generates buildings from the real tileset (three.js screenshots under a headless-Chrome check)
- [ ] No visible seams at 1 m camera distance on any adjacent tile pair (a stitching test scene renders every compatible pair)
- [ ] Repetition broken by variants; generated buildings look plausible across 10 seeds (contact sheet)
- [ ] The tileset validator from 41 and the package tests from 42 still pass

## Comments

- 2026-12-06: Filed on request.
- 2026-12-06: Restored after a truncation bug (Claude's append one-liner opened the file for writing before reading it).

- 2026-12-06: Extra reference from the user: https://forums.tigsource.com/index.php?topic=54424.msg1232002 (Phantom Brigade devlog by bac9). The pages, with images, are now saved in `.scratch/common/research/phantom-brigade-wfc/`. Read the implementation guide `.scratch/common/research/wfc-implementation-guide.md`.
- 2026-12-06: Scope widened to cover both tilesets (41's socket tiles and 45's corner-configuration tiles); see the implementation guide section 6.
- 2026-12-06: Ticket 45 landed. Coordinator review of its renders (`renders/45/` in the coordinator scratchpad):
  - Accepted: closed seams, the test buildings read as real.
  - Fix here: (1) the rusticated base uses a small-brick ashlar texture inside large block joints, so masonry shows at
    two scales; use a dressed-stone texture at block scale, or drop the modelled joints. (2) Awnings are flat uniform
    stripes; add fabric sag, valance and wear. (3) The corbel band repeats on every floor; vary it per tier, or use a
    belt course on intermediate floors and corbels only under the cornice.
  - The coordinator's diff of 45's `configset.json` symmetry table against the TS `CONFIG_TABLE` found 0 mismatches
    in 256.
- 2026-12-06: From ticket 47: `VolumeInstancedView` makes one InstancedMesh per (asset, mirrored, material part) per
  chunk, which is 130 draw calls for 2 small buildings. Merge sub-parts per material across subtypes (or BatchedMesh)
  as part of this pass. Also, the R3F demo takes 20–40 s to compile its TSL noise shaders under SwiftShader; keep
  headless screenshots in mind.
- 2026-12-06 (coordinator): Unblocked (45, 46, 50 landed). Split into two parallel Gemini 4 Neon agents with disjoint files: 43a Blender tilesets (`scripts/blender/cfg_*.py`, `wfc_*.py`: seams, stitching test scene, the 45 review fixes, variants) and 43b TS (`packages/wave-function-collapse/**`, `example/wave-function-collapse/**`: draw-call merging, socket-tile demo on real tiles, plausibility constraints, 10-seed contact sheet). Neither touches ticket 52's files.
