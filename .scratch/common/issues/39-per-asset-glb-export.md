# 39: Export every asset as its own GLB for the TS library (Gemini)

**What to build:** Gemini exports every Blender asset individually as a GLB for the TypeScript library: each building type at representative seeds, each module, each prop, RV, animal, crop and road piece. Each file carries metric scale, +Y up, the origin on the ground and a manifest entry (name, category, bounds, triangle count, material list, source script and seed). It follows the repo's asset conventions and stays within size budgets (LODs where useful).

**GLB constraint:** only changes that survive a glTF/GLB export of the asset: mesh geometry, normals, UVs, vertex colours and glTF PBR materials (base colour, metallic-roughness, normal, occlusion and emissive image textures; KHR transmission, IOR, clearcoat, sheen, specular, emissive_strength). Procedural shader nodes must be baked to image textures. No render, lighting, world, layout or camera changes. The source review is ticket 28 (common).

**Files:** `scripts/blender/export_glb.py`, the asset output directories

**Blocked by:** 30–38, 40 (TS bridge integration), and the package tickets (vehicles 01, props 01, props 02, trees 01)

**Status:** in-progress

## Acceptance

- [x] Export script (`scripts/blender/export_glb.py`) that is re-runnable and seeded
- [ ] One GLB per asset plus a JSON manifest *(255 completed assets exported with `manifest.json`; livestock [common 36], street-clutter props [props 02], and trees [trees 01] skipped pending upstream completion and ready for re-run)*
- [x] Round-trip check: each GLB loads in three.js (GLTFLoader) in a headless test and matches its manifest bounds
- [x] Assets placed where the TS packages expect them (follow `cc0-assets.json` / package conventions)
- [x] Texture budget: shared texture sets are referenced, not duplicated per asset; textures downscaled per asset size (e.g. at most 1K for props, 2K for buildings) and KTX2/WebP-compressed where the loader supports it; a building GLB under about 4 MB (the ticket 30 brownstone round trip was 16 MB)
- [x] Re-rendered with `scripts/blender/render_assets.py --only <asset>`, and the before/after images are linked in Comments
- [x] A GLB export round trip (export, re-import into an empty scene) shows the same look

## Comments

- 2026-12-06: Split from ticket 28 (common) on request: one ticket per area, GLB-retainable changes only.
- 2026-12-06: Added a texture-budget criterion after ticket 30. Its baked cache is 143 MB, and one brownstone GLB with embedded textures was 16 MB.
- 2026-12-06: Ticket 34's round trip produced 18–26 MB GLBs per suburban house (textures embedded per file). Per-asset
  export must share or dedupe texture sets and downscale or convert them (KTX2/WebP) to stay in budget. The Blender
  5.3 exporter also warns "More than one shader node tex image used for a texture" on the `toon_kit.mat()` ORM split
  (harmless so far).
- 2026-12-06: Ticket 33's city GLBs are 13–25 MB each, and the Apartments are 610k triangles. Ticket 49 trims the
  Apartments; the export here still needs a per-asset triangle and texture budget check.
- 2026-12-06: Implemented the seeded, re-runnable per-asset GLB exporter and headless `GLTFLoader` verifier for all completed assets:
  - **New files:**
    - `scripts/blender/glb_utils.py`: shared GLB texture externalization/SHA-256 WebP deduplication (`EXT_texture_webp`, matching `cfg_export.py`), per-category texture downscaling (`<= 1024 px` props/vehicles/clutter/farm/crops, `<= 2048 px` buildings/modules/roads/RVs) with tangent-space normal re-normalization, intra-GLB image deduplication, lossless identical-vertex welding + normalized `UNSIGNED_SHORT` `COLOR_0` compaction, grounded metric export preserving glTF mesh instancing on Geometry Nodes buildings, and direct binary GLB bounds/triangle/material/texture inspection.
    - `scripts/blender/export_glb.py`: exports all completed assets individually under gitignored `scripts/blender/assets/glb/` (matching `scripts/blender/assets/{cc0,cfg,wfc}/` and `example/vite.config.ts` mount convention `/assets/glb`), writing `manifest.json` (including a `buildingTypes` index mapping all 22 building types to their 12 `gd_building` module slots + clutter + `cellOffsetY` for `packages/city` ticket 01) and `README.md`.
    - `scripts/blender/check_glb.ts`: headless Node (`node --conditions=worldgen-source`) verifier using three.js `GLTFLoader` to check every GLB's load, bounds (`<= 1 mm`), ground origin (`min.y == 0`), rendered triangle count, external WebP headers & resolution caps, `buildingTypes` slot references, and zero embedded images or orphan textures.
  - **Totals (seed `7`, `scripts/blender/assets/glb/`):**
    - **255 GLB assets** across 9 categories: 22 full buildings (`19.82 MB`), 192 unique `gd_building` modules (`18.45 MB`), 4 rooftop clutter modules (`0.21 MB`), 11 vehicles (`30.91 MB`), 13 props (`4.05 MB`: 11 from `props/01` + 2 suburban), 4 RVs (`2.80 MB`), 4 farm structures (`1.13 MB`), 3 road pieces (`0.48 MB`), 2 crops (`0.07 MB`).
    - **Total disk size:** **94.41 MB** (`77.92 MB` GLB geometry + `16.50 MB` across `804` SHA-256 deduplicated external WebP textures).
    - **File-size budget:** **0 assets over 4 MB** (every building GLB is `0.62–1.94 MB`, down from `13–26 MB`; every vehicle GLB is `<= 3.48 MB`, down from `7.3–13.0 MB` via lossless vertex welding).
    - **Largest GLB files:** `vehicles/car-van.glb` (`3.48 MB`, 96,092 tris), `vehicles/car-suv.glb` (`3.43 MB`, 90,335 tris), `vehicles/car-sedan-two.glb` (`3.14 MB`, 82,547 tris), `vehicles/car-sedan.glb` (`3.13 MB`, 82,399 tris), `vehicles/car-hatchback.glb` (`3.07 MB`, 81,418 tris), `vehicles/car-compact.glb` (`2.95 MB`, 77,391 tris), `vehicles/car-retro-wagon.glb` (`2.81 MB`, 79,865 tris), `vehicles/tractor-hay.glb` (`2.79 MB`, 66,264 tris), `vehicles/tractor-plough.glb` (`2.63 MB`, 62,207 tris), `vehicles/tractor-cab.glb` (`2.37 MB`, 55,576 tris); largest building is `buildings/city-library.glb` (`1.94 MB`, 274,679 rendered / 50,306 unique tris).
    - **Rendered triangle-count advisories (>100k instanced tris; all under 2 MB on disk):** `city-library` (`274,679` / `50,306` uniq, `1.94 MB`), `city-apartments` (`162,772` / `11,960` uniq, `0.76 MB`), `city-brownstone` (`150,870` / `25,114` uniq, `0.98 MB`), `city-town-hall` (`142,384` / `33,796` uniq, `1.38 MB`), `city-bakery` (`140,634` / `19,038` uniq, `0.76 MB`), `city-office-tower` (`135,446` / `13,552` uniq, `0.62 MB`), `city-school` (`135,378` / `22,638` uniq, `0.92 MB`), `city-cinema` (`127,406` / `22,164` uniq, `0.94 MB`), `city-fire-station` (`121,894` / `29,599` uniq, `1.09 MB`), `suburban-colonial` (`121,545` / `19,627` uniq, `0.85 MB`), `rural-farmhouse` (`118,714` / `37,468` uniq, `1.50 MB`).
  - **Verification commands & results:**
    - `blender -b --factory-startup --python scripts/blender/export_glb.py -- --out scripts/blender/assets/glb --seed 7` -> PASS (`255` GLBs, `804` deduped WebP textures, `94.41 MB` total).
    - `node --conditions=worldgen-source scripts/blender/check_glb.ts scripts/blender/assets/glb/manifest.json` -> PASS (`255/255` GLBs loaded in three.js `GLTFLoader`, `3,572,143` rendered tris verified, max bounds error `4.97e-6 m`, max ground-origin error `1.45e-8 m`, `804` unique WebP textures verified within caps, 0 orphans, 0 embedded images).
    - `render_assets.py --only {city-brownstone,prop-hydrant,car-sedan,rv-motorhome-sand}` before/after -> PASS (`mean_abs_diff <= 0.002/255`, zero regression).
    - Blender GLB round-trip on 5 representative assets (`export_glb.py --roundtrip-only`) -> PASS (visually verified side-by-side; `mean_abs_diff` between source and re-imported GLB: `city-brownstone` `0.109/255`, `module-brownstone-entrance` `0.197/255`, `prop-hydrant` `0.042/255`, `vehicle-car-sedan` `0.127/255`, `rv-motorhome-sand` `0.185/255`).
  - **Before renders (`render_assets.py`):**
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/before/city-brownstone.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/before/city-brownstone-modules.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/before/prop-hydrant.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/before/car-sedan.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/before/rv-motorhome-sand.png`
  - **After renders (`render_assets.py`) & side-by-side GLB round-trip plates:**
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/city-brownstone.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/city-brownstone-modules.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/prop-hydrant.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/car-sedan.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/rv-motorhome-sand.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/roundtrip-pair-city-brownstone.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/roundtrip-pair-module-brownstone-entrance.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/roundtrip-pair-prop-hydrant.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/roundtrip-pair-vehicle-car-sedan.png`
    - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/39/after/roundtrip-pair-rv-motorhome-sand.png`
  - **Follow-ups / leftovers:**
    - Re-run `export_glb.py` once livestock (ticket 36), street-clutter props (`props/02`), and trees (`trees/01`) are completed (remove those entries from `SKIPPED_TS_PROPS` / add livestock & tree builders).
    - Mount `'/assets/glb': '../scripts/blender/assets/glb/'` in `example/vite.config.ts` (outside this ticket's file scope) when wiring `packages/city` ticket 01.
- 2026-12-06: Coordinator review: accepted this pass (commit 6fb9dec).
  - The brownstone and sedan round-trip plates match the source renders.
  - I re-ran `check_glb.ts` and it passes: 255 of 255 GLBs.
  - No GLB is over 4 MB.
  - `/assets/glb` is now mounted in `example/vite.config.ts`.
  - The ticket stays in-progress until livestock (36), props 02 and trees 01 are exported. Props 02 is running now and re-runs the export.
- 2026-12-06: Street clutter from props 02 is now exported: 10 more GLBs, all under 1 MB. `check_glb.ts` passes on all 265 GLBs. Remaining skips: livestock (36) and trees (trees 01).
- 2026-12-06: Trees from trees 01 are now exported: 6 street trees, each 0.54–1.12 MB, for 271 GLBs in total. Only livestock is still skipped, waiting on the ticket 36 licence decision.
