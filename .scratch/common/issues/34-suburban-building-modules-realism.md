# 34: Suburban building modules: openings, roofs and per-type detail

**What to build:** Fix the six house styles, the supermarket and the RV office: wainscots, bases, clapboard and battens are cut around openings; roof-related trim fits the fixed roof generator; each type's per-type items are applied.

**GLB constraint:** only changes that survive a glTF/GLB export of the asset: mesh geometry, normals, UVs, vertex colours and glTF PBR materials (base colour, metallic-roughness, normal, occlusion and emissive image textures; KHR transmission, IOR, clearcoat, sheen, specular, emissive_strength). Procedural shader nodes must be baked to image textures. No render, lighting, world, layout or camera changes. The source review is ticket 28 (common).

**Files:** `scripts/blender/suburban_types.py`

**Blocked by:** 30 (materials), 32 (roof-dependent items)

**Status:** ready-for-agent

## Acceptance

- [ ] R9 (suburban): no dressing covers an opening
- [ ] R22 Ranch House
- [ ] R23 Colonial
- [ ] R24 Craftsman
- [ ] R25 Cape Cod (seated dormers)
- [ ] R26 Modern Farmhouse
- [ ] R27 Mid-Century
- [ ] R28 Supermarket
- [ ] R29 RV Park Office
- [ ] Re-rendered with `scripts/blender/render_assets.py --only <asset>`, and the before/after images are linked in Comments
- [ ] A GLB export round trip (export, re-import into an empty scene) shows the same look

## Comments

- 2026-12-06: Split from ticket 28 (common) on request: one ticket per area, GLB-retainable changes only.
