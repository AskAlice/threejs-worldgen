# 33: City building modules: openings, proportions and per-type detail

**What to build:** Fix the geometry of the ten city types. Wall dressings (rustication, wainscots, bands) are cut around every registered opening. Doors and railings get real dimensions. Each type's per-type items are applied as geometry plus its materials from ticket 30; the stylised elements (giant cupcake, neon star, cartoon signage) become realistic equivalents.

**GLB constraint:** only changes that survive a glTF/GLB export of the asset: mesh geometry, normals, UVs, vertex colours and glTF PBR materials (base colour, metallic-roughness, normal, occlusion and emissive image textures; KHR transmission, IOR, clearcoat, sheen, specular, emissive_strength). Procedural shader nodes must be baked to image textures. No render, lighting, world, layout or camera changes. The source review is ticket 28 (common).

**Files:** `scripts/blender/building_types.py`

**Blocked by:** 30 (materials), 32 (roof-dependent items)

**Status:** ready-for-agent

## Acceptance

- [ ] R9 (city): no dressing covers a window or door opening on any city type
- [ ] R11 (city): doors at least 2.1 m, railings 1.0–1.1 m
- [ ] R12 Brownstone
- [ ] R13 Diner
- [ ] R14 Bakery (no cupcake, realistic mansard and turret)
- [ ] R15 Fire Station
- [ ] R16 Library
- [ ] R17 Office Tower
- [ ] R18 Apartments (open balconies, real fire-escape lattice)
- [ ] R19 Town Hall
- [ ] R20 Cinema
- [ ] R21 School (stair-tower gaps)
- [ ] Re-rendered with `scripts/blender/render_assets.py --only <asset>`, and the before/after images are linked in Comments
- [ ] A GLB export round trip (export, re-import into an empty scene) shows the same look

## Comments

- 2026-12-06: Split from ticket 28 (common) on request: one ticket per area, GLB-retainable changes only.
