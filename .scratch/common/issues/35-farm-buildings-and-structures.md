# 35: Farm buildings and structures

**What to build:** Fix the farm types and structures: farmhouse, barn, machine shed and chicken coop; silos, water trough and round bale.

**GLB constraint:** only changes that survive a glTF/GLB export of the asset: mesh geometry, normals, UVs, vertex colours and glTF PBR materials (base colour, metallic-roughness, normal, occlusion and emissive image textures; KHR transmission, IOR, clearcoat, sheen, specular, emissive_strength). Procedural shader nodes must be baked to image textures. No render, lighting, world, layout or camera changes. The source review is ticket 28 (common).

**Files:** `scripts/blender/rural_types.py`; the structure builders in `scripts/blender/rural.py`

**Blocked by:** 30 (materials), 32 (roof-dependent items)

**Status:** ready-for-agent

## Acceptance

- [ ] R30 Farmhouse (porch stairs open, clapboard cut)
- [ ] R31 Barn (batten cut, cupola on the ridge)
- [ ] R32 Machine Shed
- [ ] R33 Chicken Coop (real scale, wire mesh)
- [ ] R59 Silos (hollow ladder cage, dome seam, unloader chute)
- [ ] R60 Water Trough (hollow, corrugated, water surface)
- [ ] R61 Round Bale
- [ ] Re-rendered with `scripts/blender/render_assets.py --only <asset>`, and the before/after images are linked in Comments
- [ ] A GLB export round trip (export, re-import into an empty scene) shows the same look

## Comments

- 2026-12-06: Split from ticket 28 (common) on request: one ticket per area, GLB-retainable changes only.
