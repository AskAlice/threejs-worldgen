# 05: Upgrade PopulationOverlay PBR shading, depth sorting, emissive lights & full-horizon population shots

**What to build:** Upgrade `packages/city/src/population-overlay.ts` from unlit double-sided translucent `MeshBasicNodeMaterial` (`depthWrite: false`) to shaded PBR `MeshStandardNodeMaterial` with clean depth sorting, warm HDR `emissiveNode` in `lights` mode, non-clipping elevated network ribbons, and full-terrain horizon framing in landing captures.

**Priority:** P1
**Photorealism Audit:** `population` (`PopulationOverlay` / `landing/media/population/*.jpg`: 2.1/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `PopulationOverlay` computes valid face normals and uses `MeshStandardNodeMaterial` (`FrontSide`, clean depth sorting without double-blended seams or foreground terrain bleed)
- [ ] `mode: 'lights'` drives warm sodium-amber HDR `emissiveNode` over darkened night terrain/water matching `planet-population.ts` rather than flat muddy yellow/brown hexes
- [ ] Network corridors (`buildLines`) ride cleanly above `max(ground, cellTop) + networkOffset` (or drape onto terrain surfaces when flat) instead of clipping through extruded 400 m prisms
- [ ] All 7 `landing/media/population/*.jpg` shots (plus any regional 3D overlay toggle in `city.ts` / `terrain.ts`) show full-horizon `WorldTerrain` + `Sky` + `Ocean` with zero empty `#0b1322` navy void

## Visual Defects / Root Cause
- `packages/city/src/population-overlay.ts:106,180-182,262-280` uses unlit `MeshBasicNodeMaterial({ side: DoubleSide, transparent: true })` with `depthWrite: false` whenever `opacity < 1`, causing unsorted prism overlap artifacts and terrain bleed-through.
- `population-overlay.ts:107,290-334` draws jagged 1 px `LineBasicNodeMaterial` lines at fixed `networkOffset: 3` m through `400 m` extruded hex columns.
- Existing `landing/media/population/*.jpg` renders sit atop a jagged rectangle of ground surrounded ~85% by empty `#0b1322` void.

## Implementation
- `packages/city/src/population-overlay.ts`: Emit per-face normals in `buildCells()`, switch to `MeshStandardNodeMaterial` (with opaque depth-prepass or `FrontSide` `depthWrite: true`), wire `emissiveNode` for `lights` mode, and conform `buildLines()` dynamically over prism tops / anti-aliased ribbons.
- Re-capture `landing/media/population/*.jpg` over full-coverage `WorldTerrain`, `Sky`, and `Ocean`.

## Related
- #37
