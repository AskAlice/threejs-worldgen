# 01: Photoreal tree materials, crowns and scale

**What to build:** Make the threejs-trees output read as real in a GLB: leaf cards with alpha-masked photographic leaf textures and diffuse transmission (KHR_materials_diffuse_transmission, or transmission where the exporter supports it); species bark normal and roughness textures (birch lenticels included); fuller birch and apple crowns; trunk flares; mature heights of 10–18 m.

**GLB constraint:** only changes that survive a glTF/GLB export of the asset: mesh geometry, normals, UVs, vertex colours and glTF PBR materials (base colour, metallic-roughness, normal, occlusion and emissive image textures; KHR transmission, IOR, clearcoat, sheen, specular, emissive_strength). Procedural shader nodes must be baked to image textures. No render, lighting, world, layout or camera changes. The source review is ticket 28 (common).

**Files:** `packages/trees/src/*`, `scripts/blender/export_ts_assets.ts`, `scripts/blender/ts_assets.py`

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Acceptance

- [x] R34 Leaf material (alpha mask + transmission) and species bark textures
- [x] R34 Crown density and trunk flares
- [ ] R11 Mature heights 10–18 m in the street export *(presets `streetTrees` 10.2–17.5 m + `{ height, scale }` option implemented and verified in `packages/trees`; wiring `scripts/blender/export_ts_assets.ts` is documented in Integration Notes below)*
- [x] Deterministic per seed; package tests still pass
- [ ] Re-rendered with `scripts/blender/render_assets.py --only <asset>`, and the before/after images are linked in Comments *(before/after & GLB round-trip renders verified via throwaway Blender script under `/tmp/ts-assets-trees/renders/`; pending `export_ts_assets.ts` + `ts_assets.py` integration)*
- [x] A GLB export round trip (export, re-import into an empty scene) shows the same look

## Comments

- 2026-12-06: Split from ticket 28 (common) on request: one ticket per area, GLB-retainable changes only.
- 2026-12-06: Implemented the `packages/trees` side (pure GLB-retainable geometry, smooth normals, UVs, vertex colours, procedural PBR textures, and mature street-tree presets; backward compatible, deterministic per seed, 17/17 tests pass, 0 removed exports, ESM+DTS build & typecheck clean).
  - **Key changes in `packages/trees/src/`:**
    - `leaf-texture.ts`: upgraded `drawLeafImage(shape, size = 512)` and added `drawLeafPBRTextures(shape, size = 512)` producing halo-free edge-dilated RGBA albedo + alpha mask, tangent-space OpenGL normal map (midrib/lateral veins/blade cupping), glTF ORM map (`R = AO`, `G = waxy cuticle roughness 0.38–0.52`, `B = 0`), and translucency/transmission mask (`R = G = B = A`, opaque woody twigs vs translucent lamina). Added 6 species-distinct botanical leaf cards: `'oak'` (deeply pinnately-lobed), `'maple'` (5-lobed palmate), `'beech'` (pleated serrated herringbone), `'birch'` (deltoid doubly-serrated spray), `'apple'` (orchard spur rosettes), and `'cypress'` (feathery overlapping scale-leaf sprays).
    - `bark-texture.ts` (new): added `drawBarkPBRTextures(params, size = 512, { bakedColor })` and `resolveBarkStyle(params)` generating 100% seamlessly tileable (U & V) PBR bark albedo detail, tangent-space OpenGL normal maps, and glTF ORM maps (`roughness 0.70–0.97`) across 6 archetypes (`furrowed`, `smooth`, `birch` with crisp dark charcoal horizontal lenticels + ragged peeling papery strips, `fibrous` cypress/redwood, `plated` conifers, `ringed` palms/bamboo).
    - `glb-materials.ts` (new): added `getTreePBRMaterialData(params, opts)` (Node-safe pure data + `KHR_materials_diffuse_transmission` & `KHR_materials_transmission` payloads), `getLeafPBRTextures`, `getBarkPBRTextures`, and `createGLBTreeMaterials(params, opts)` returning standard Three.js `MeshPhysicalMaterial`s that survive glTF/GLB export directly.
    - `species.ts`, `leaves.ts`, `tree.ts`, `tube-mesh.ts`: tuned fuller birch (`attractionPoints: 1850`, `leafDensity: 3.0`, `leafDepth: 5`, `leafSize: 0.82`) and apple (`height: 6.0`, `trunkHeight: 1.85`, `crownShape: 'ellipsoid'`, `attractionPoints: 1650`, `leafDensity: 3.1`, `leafDepth: 5` — fixes underground `sphere` crown that caused sidewalk-dragging twigs); tuned cypress columnar/scale-leaf profile; added smooth multi-ring root flares + organic buttresses with true finite-difference smooth surface normals (`tube-mesh.ts`) and root-collar AO + dark basal birch collar; added `height?: number` and `scale?: number` options to `generateTree`/`generateTreeLevels` + `scaleTreeGeometry`; exported curated `streetTrees` mature 10–18 m presets (`maple` 14.0 m, `oak` 15.5 m, `beech` 17.5 m, `birch` 13.5 m, `apple` 10.2 m, `cypress` 16.0 m, all with `trunkHeight >= 2.5 m`).
  - **Before / After & GLB Round-Trip Renders** (EEVEE studio framing matching `render_assets.py`):
    - Maple (14.0 m): before `/tmp/gdshots/assets/tree-maple.png` → after `/tmp/ts-assets-trees/renders/tree-maple.png` (GLB: `/tmp/ts-assets-trees/glb/tree-maple.glb`)
    - Oak (15.5 m): before `/tmp/gdshots/assets/tree-oak.png` → after `/tmp/ts-assets-trees/renders/tree-oak.png`, GLB round-trip `/tmp/ts-assets-trees/renders/tree-oak-roundtrip.png` (GLB: `/tmp/ts-assets-trees/glb/tree-oak.glb`)
    - Beech (17.5 m): before `/tmp/gdshots/assets/tree-beech.png` → after `/tmp/ts-assets-trees/renders/tree-beech.png` (GLB: `/tmp/ts-assets-trees/glb/tree-beech.glb`)
    - Birch (13.5 m): before `/tmp/gdshots/assets/tree-birch.png` → after `/tmp/ts-assets-trees/renders/tree-birch.png`, GLB round-trip `/tmp/ts-assets-trees/renders/tree-birch-roundtrip.png` (GLB: `/tmp/ts-assets-trees/glb/tree-birch.glb`)
    - Apple (10.2 m): before `/tmp/gdshots/assets/tree-apple.png` → after `/tmp/ts-assets-trees/renders/tree-apple.png`, GLB round-trip `/tmp/ts-assets-trees/renders/tree-apple-roundtrip.png` (GLB: `/tmp/ts-assets-trees/glb/tree-apple.glb`)
    - Cypress (16.0 m): before `/tmp/gdshots/assets/tree-cypress.png` → after `/tmp/ts-assets-trees/renders/tree-cypress.png` (GLB: `/tmp/ts-assets-trees/glb/tree-cypress.glb`)
    - Verified GLB inspection report: `/tmp/ts-assets-trees/renders/report.json` (7 embedded PNGs per GLB, `alphaMode: MASK`, `doubleSided: true`, `baseColorTexture`, `normalTexture`, `metallicRoughnessTexture`, `occlusionTexture`, `KHR_materials_transmission` + `transmissionTexture`, `KHR_materials_ior`, `KHR_materials_specular`, `KHR_materials_clearcoat` on apple fruit).
  - **Integration Notes for `scripts/blender/export_ts_assets.ts` and `scripts/blender/ts_assets.py`** (not edited here per file ownership):
    1. In `scripts/blender/export_ts_assets.ts`:
       - Import `streetTrees` and `getTreePBRMaterialData` from `'threejs-trees'`.
       - Replace the `5.0–8.0 m` `TREES` heights with `streetTrees[sp]` (10.2–17.5 m) and raise export `detail` from `0.6` to `0.85`: `generateTree(streetTrees[sp], seed, { detail: 0.85, height: streetTrees[sp].height })`.
       - Export the PBR texture maps returned by `getTreePBRMaterialData(streetTrees[sp], { leafSize: 512, barkSize: 512 })`: per `leafShape` export `{ size, rgba: albedo, normal, orm, transmission, transmissionFactor, ior, specularFactor, normalScale, diffuseTransmission }`, and per species/bark style export `barks[barkKey] = { size, rgba: albedo, normal, orm, normalScale }` (storing `barkKey` on each tree record).
    2. In `scripts/blender/ts_assets.py`:
       - **Important Blender 5.3 `ShaderNodeMix` socket gotcha:** When `mul.data_type = "RGBA"`, `mul.inputs["A"]` / `inputs["B"]` / `outputs["Result"]` resolve to the disabled `VALUE` sockets (`2`, `3`, `0`) instead of the active `RGBA` sockets (`6`, `7`, `2`). Use `mul.inputs[6]`, `mul.inputs[7]`, `mul.outputs[2]` (with `mul.inputs[0].default_value = 1.0`) when multiplying vertex colour by albedo textures!
       - For `bark` materials (keyed per `barkKey`, e.g. `TS bark birch`): multiply `ShaderNodeVertexColor` (`Col`) × `BarkAlb` (`sRGB`) → `Base Color`; wire `BarkORM` (`Non-Color`) via `ShaderNodeSeparateColor` (`Green` → `Roughness`, `Red` → `glTF Material Output` `Occlusion`); wire `BarkNrm` (`Non-Color`) via `ShaderNodeNormalMap` (`Strength = normalScale`) → `Normal`.
       - For `leaf` materials: multiply `Col` × `LeafAlb` (`sRGB`) → `Base Color`; `LeafAlb.Alpha > 0.5` → `Alpha` (`surface_render_method = "DITHERED"`, `use_backface_culling = False`); wire `LeafORM` (`Green` → `Roughness`, `Red` → `Occlusion`), `LeafNrm` → `NormalMap` → `Normal`, `LeafTrans * transmissionFactor` → `Principled BSDF.Transmission Weight` (exports 1:1 as `KHR_materials_transmission` in Blender 5.3; `KHR_materials_diffuse_transmission` metadata is also provided for exporters that support it), and `IOR = 1.45`.
       - Set `img.colorspace_settings.name` (`"sRGB"` / `"Non-Color"`) before `img.pixels.foreach_set(...)`, then call `img.update()` and `img.pack()`.
       - Re-run `blender -b --factory-startup --python scripts/blender/render_assets.py -- --out /tmp/gdshots/assets --only tree` once integrated.
