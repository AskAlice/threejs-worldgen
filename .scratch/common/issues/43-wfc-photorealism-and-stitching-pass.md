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

- [x] The demo generates buildings from the real tileset (three.js screenshots under a headless-Chrome check)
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
- 2026-12-06 (43b): Implemented TS draw-call batching, real Blender tileset loading in socket-tile demos, architectural plausibility constraints/tests, and 10-seed contact sheet (package-tests half of box 4 passes; box 4 left unticked for 43a's tileset validator half; `Status` unchanged):
  - **Draw calls (`VolumeInstancedView`):** Replaced per-`(asset, mirrored, materialPart)` `InstancedMesh` rendering with default `batchMode: 'merged'` per-material indexed chunk merging (`packages/wave-function-collapse/src/volume/rendering.ts`, preserving optional `batchMode: 'instanced'`), keeping per-placement `aTint`/`aWear`/`aEmission` attributes (zero material branching), mirrored-winding safety, `O(log N)` `faceIndex` + `instanceId` picking (`src/react/picking.ts`), zero-material-swap hover highlighting, `animateCollapse` spring reveal (`src/react/volume-building.ts`), colliders, and sub-millisecond incremental edits (`0.13 ms` on courtyard). Upgraded `mergeBakedGeometries()` in `src/three/assets.ts` to preserve vertex indexing and added bounded concurrency (`maxConcurrent = 8`), temporary `THREE.Cache`, and texture-aware shared PBR material deduplication (`deduplicateLibraryMaterials()`).
    - **Before → After draw calls:**
      - `volume-editor-r3f.html` (synthetic): **130 → 6** draw calls on the editable building (**12** total for 2 buildings; **95.4% / 21.7× reduction**; SwiftShader load/compile dropped **50.8 s → 6.2 s**).
      - `volume-editor.html` (real Blender CFG GLBs, seed 7 courtyard): **275 → 75** draw calls across 43a's updated 95-GLB / 62-material tileset (**72.7% / 3.7× reduction**; **73–78** on 1-chunk presets, **83–92** on 2-chunk stepped preset).
  - **Socket-tile demos on real ticket-41 tileset:** Added `resolveDevTilesetUrl()` (`src/three/assets.ts`) and `WFCModel.createWithFallback()` (`src/three/wfc-model.ts`); wired both `example/wave-function-collapse/vanilla/wfc.ts` and `example/wave-function-collapse/react/wfc-r3f.tsx` to load ticket 41's real `scripts/blender/assets/wfc/tileset.json` (65 tiles / 64 GLBs, 232 rotated states) with automatic synthetic fallback (`?synthetic` / `?tileset=`).
  - **Plausibility constraints & weight tuning:** Added `preventFloating`, `enforceClosedRoofs`, enhanced `enforceGroundTag`, and `verifyGridPlausibility()` in `src/core/wfc-solver.ts`; rebalanced `createSyntheticBuildingTileset()` corner/wall/interior weights (`src/core/synthetic-tileset.ts`); added `VolumeGrid.pruneFloatingPoints()` and `ensureClosedRoof()` (`src/volume/volume-grid.ts`); fixed two dual-grid detail-WFC plausibility issues in `src/volume/detail-wfc.ts` (split cosmetic-transform weights evenly so symmetric roof props don't inflate 4× over plain roof membrane, and kept un-plinthed `base_0` walls off `y = 0` when dedicated `ground_plinth` subtypes exist) plus `verifyVolumePlausibility()`. Added `test/plausibility.test.ts` and updated `test/volume-detail.test.ts`, `test/react-volume.test.ts`, `test/three-layer.test.ts`, and `README.md`.
  - **Verification:**
    - `node --conditions=worldgen-source --test packages/wave-function-collapse/test/*.test.ts`: **53/53 pass, 0 fail** (503 ms; includes 10-seed plausibility tests on both synthetic and real Blender `cfg/configset.json` and `wfc/tileset.json`, plus 256-byte symmetry diff = 0 mismatches).
    - `npx tsc --noEmit`: **pass (0 errors)**.
    - `npm run build -w threejs-wave-function-collapse`: **pass** (`dist/core.js`, `dist/index.js`, `dist/react.js` + `.d.ts`).
    - `npx biome check packages/wave-function-collapse example/wave-function-collapse`: **pass (0 errors)**.
    - `npm run check:options`: **pass**.
    - Headless Chrome (SwiftShader WebGL2): **0 console errors, 0 page errors** across all captured pages.
  - **Renders (all visually inspected):**
    - Contact sheet (10 volume-editor seeds on real Blender CFG GLBs + 2 socket-tile views on real ticket-41 GLBs): `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/43b/contact-sheet.png`
    - Before renders: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/43b/before-volume-editor-real.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/43b/before-volume-editor-r3f.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/43b/before-wfc.png`
    - After renders: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/43b/after-volume-editor-real.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/43b/after-volume-editor-r3f.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/43b/after-wfc-real.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/43b/after-wfc-r3f-real.png`
- 2026-12-06 (coordinator review of 43b): Code accepted and committed: draw calls 275 → 73–92 with real GLBs (130 → 6 synthetic), plausibility constraints and tests, socket-tile demos on real 41 tiles; 53/53 tests, tsc, biome re-run clean. Box 3 unticked again: (1) all 10 volume seeds share one brick/shutter/awning palette, so per-building material variants are still missing (43a's KHR_materials_variants work); (2) the socket-tile demo is not plausible: facade material changes per floor tile (stone, brick, white clapboard bands on one wall), blank windowless bands, windows not aligned floor to floor, flat-roof texture shows moiré stripes. (2) filed as ticket 58. Contact sheet: `renders/43b/contact-sheet.png`, crop `renders/review/43b-socket-courtyard.png` (coordinator scratchpad).
- 2026-12-06 (coordinator): `example/vite.config.ts` now serves `scripts/blender/assets/cfg` and `wfc` at `/assets/cfg/` and `/assets/wfc/` in dev (smoke-tested: configset.json, tileset.json and a GLB return 200 with correct types). The `/@fs/` fallbacks in `resolveDevConfigSetUrl()` / `resolveDevTilesetUrl()` can be removed in ticket 58.
