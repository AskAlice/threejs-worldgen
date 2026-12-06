# 36: Livestock and crops with real anatomy

**What to build:** Replace the box livestock with organic meshes (sculpted or CC0-scanned) with hide, wool and skin textures, at real scale. Upgrade the crop meshes.

**GLB constraint:** only changes that survive a glTF/GLB export of the asset: mesh geometry, normals, UVs, vertex colours and glTF PBR materials (base colour, metallic-roughness, normal, occlusion and emissive image textures; KHR transmission, IOR, clearcoat, sheen, specular, emissive_strength). Procedural shader nodes must be baked to image textures. No render, lighting, world, layout or camera changes. The source review is ticket 28 (common).

**Files:** the animal and crop builders in `scripts/blender/rural.py`

**Blocked by:** 35 (shares `rural.py`; land it first or coordinate)

**Status:** ready-for-agent

## Acceptance

- [ ] R53 Cows (Holstein and brown; real anatomy, hide texture)
- [ ] R54 Sheep (fleece mesh and texture)
- [ ] R55 Pigs (connected tail, skin texture)
- [ ] R56 Chickens at about 0.35 m, with wings, tail and feet
- [ ] R57 Corn stalk geometry and leaf texture with alpha
- [ ] R58 Wheat: heads attached, awns, denser tufts
- [ ] R11 (rural scale part)
- [ ] Re-rendered with `scripts/blender/render_assets.py --only <asset>`, and the before/after images are linked in Comments
- [ ] A GLB export round trip (export, re-import into an empty scene) shows the same look

## Comments

- 2026-12-06: Split from ticket 28 (common) on request: one ticket per area, GLB-retainable changes only.
