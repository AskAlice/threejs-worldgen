# 02: New street-clutter props

**What to build:** Add the missing street-clutter kinds to threejs-props: storm drain inlet, manhole cover, street-name sign, speed-limit sign, curbside wheeled bin with lid, utility pole with transformer and crossarms (it extends the existing power pole), hedge block and garden bed.

**GLB constraint:** only changes that survive a glTF/GLB export of the asset: mesh geometry, normals, UVs, vertex colours and glTF PBR materials (base colour, metallic-roughness, normal, occlusion and emissive image textures; KHR transmission, IOR, clearcoat, sheen, specular, emissive_strength). Procedural shader nodes must be baked to image textures. No render, lighting, world, layout or camera changes. The source review is ticket 28 (common).

**Files:** `packages/props/src/*`

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Acceptance

- [x] R65 (asset part): every new kind in the props catalogue with variants and tests
- [ ] Each kind is exported through `export_ts_assets.ts` and visible in `render_assets.py` *(blocked on Blender integration edits to `scripts/blender/export_ts_assets.ts` and `scripts/blender/ts_assets.py`; exact entries listed below)*
- [ ] Re-rendered with `scripts/blender/render_assets.py --only <asset>`, and the before/after images are linked in Comments *(standalone Blender visual renders are linked below)*
- [x] A GLB export round trip (export, re-import into an empty scene) shows the same look

## Comments

- 2026-12-06: Split from ticket 28 (common) on request: one ticket per area, GLB-retainable changes only.
- 2026-12-06: Implemented all 8 street-clutter items (7 new `PropKind`s + extended `power-pole`) in `packages/props/` (`src/catalog.ts`, `src/geometry.ts`, `src/materials.ts`, `src/assets.ts`, `test/props.test.ts`):
  - `storm-drain` (`variants: ['curb', 'grate']`): combined curb-throat catch basin + gutter grate inlet, and flush roadway square cast-iron grate with dark interior pit & corner bolts.
  - `manhole` (`variants: ['iron', 'utility']`): round cast-iron sewer/storm cover with asphalt halo, seating ring, concentric tread rings, 8 radial lugs & pick holes; rectangular twin-leaf ribbed telecom/electric vault cover.
  - `street-name-sign` (`variants: ['cross', 'single']`): galvanized post with footing & finial, cast-aluminum cross-piece clamps, double-sided bordered aluminum blades with raised geometric street names (`MAIN ST`, `OAK AVE`, `ELM RD`, etc.); also shared by `sign/name`.
  - `speed-limit-sign` (`variants: ['25', '35', '45', '55']`): perforated galvanized `u-channel` post with mounting bolts, aluminum backplate, MUTCD R2-1 white face with inset black border and bold geometric `SPEED / LIMIT / <N>` legend; also shared by `sign/speed`.
  - `curbside-bin` (`variants: ['trash', 'recycling', 'compost']`): tapered ribbed HDPE residential cart with overhanging sloped hinged lid, rear push-handle bar, front steel lifter catch bar, steel axle & 2 hubcapped wheels resting on `y = 0`; also shared by `bin/wheelie`.
  - `power-pole` extended (`variants: ['wood', 'concrete', 'transformer']`): upgraded dual crossarms with steel saddle plates, V-braces & tiered porcelain/glass insulators, pole-mounted cylindrical distribution transformer (always on `transformer`, seeded on `wood`/`concrete`) with mounting straps, cooling fins, ribbed HV porcelain bushings, fuse cutout & jumper cables, plus vertical ground conduit & climbing rungs (preserving `attach.length === 3`).
  - `hedge-block` (`variants: ['trimmed', 'natural']`, honours `length`): densely layered organic `foliage` clusters over a shaded woody stem core using new `'foliage'` material (calibrated olive/boxwood greens).
  - `garden-bed` (`variants: ['timber', 'stone', 'brick']`, honours `length`): raised sleeper timber / dry-stack stone / clay brick edging, mounded dark loamy `'soil'` bed, and layered ornamental shrubs, perennials & muted flower clusters (`'foliage'`).
  - **Renders & GLB round-trip proof:**
    - Contact sheet (all new kinds): `/tmp/ts-assets-props/renders/sheet-ticket02.png`
    - Isolated renders: `/tmp/ts-assets-props/renders/ticket02-{storm-drain-curb,storm-drain-grate,manhole-iron,manhole-utility,street-name-sign,speed-limit-sign,curbside-bin,utility-pole-transformer,hedge-block-trimmed,hedge-block-natural,garden-bed-timber,garden-bed-stone}.png`
    - GLB round trip (`/tmp/ts-assets-props/glb/props_roundtrip.glb` re-imported into an empty scene): `/tmp/ts-assets-props/renders/sheet-glb-roundtrip.png`
  - **Integration notes for `scripts/blender/export_ts_assets.ts` and `scripts/blender/ts_assets.py` (not edited here due to file ownership):**
    1. Add these entries to `PROPS` in `scripts/blender/export_ts_assets.ts`:
       ```ts
       ['Storm Drain', 'storm-drain', 'curb', 1],
       ['Storm Drain Grate', 'storm-drain', 'grate', 2],
       ['Manhole', 'manhole', 'iron', 1],
       ['Manhole Utility', 'manhole', 'utility', 2],
       ['Street Name Sign', 'street-name-sign', 'cross', 1],
       ['Speed Limit Sign', 'speed-limit-sign', '35', 1],
       ['Curbside Bin', 'curbside-bin', 'recycling', 1],
       ['Utility Pole', 'power-pole', 'transformer', 1],
       ['Hedge Block', 'hedge-block', 'trimmed', 1, 2.5],
       ['Garden Bed', 'garden-bed', 'stone', 2, 2.4]
       ```
    2. Add `foliage` (`rough=0.72, metal=0, coat=0`) and `soil` (`rough=0.95, metal=0, coat=0`) entries to `LOOKS` in `scripts/blender/ts_assets.py` (alongside the normal-export and material updates noted in ticket 01).
    3. Re-run `node --conditions=worldgen-source scripts/blender/export_ts_assets.ts scripts/blender/assets` and `blender -b --factory-startup --python scripts/blender/render_assets.py -- --only prop-`.
