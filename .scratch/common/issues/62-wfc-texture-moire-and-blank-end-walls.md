# 62: WFC demos: texture moiré at distance, blank wing-end walls, small placement polish

**Status:** open
**Blocked by:** none
**Found:** 2026-12-06, coordinator review of ticket 43 box 3 contact sheets
**Files:** `packages/wave-function-collapse/src/three/assets.ts` (texture setup), `packages/wave-function-collapse/src/core/socket-coherence.ts`, `packages/wave-function-collapse/src/volume/detail-wfc.ts`, `example/wave-function-collapse/vanilla/volume-editor.ts`; flashing fix in `scripts/blender/wfc_profiles.py` / `wfc_tiles.py` (Blender, separate agent)

## Problem

- Flat roofs show concentric moiré rings and limestone walls show fine horizontal striping at grazing angles (`renders/43-box3/after/wfc-seed-05.png`). Textures loaded from the GLBs get no `anisotropy`; only the grammar's procedural roof textures set it. Breaks the no-sparkle/no-moiré rule (common ticket 19).
- Socket demo: 2-bay wing-end facades come out completely blank (`wfc-seed-05`, `wfc-seed-10`). The max plain run of 2 allows a whole short facade to be plain.
- Volume seed 2: `mb_loading_dock` lands on a secondary storefront facade; keep loading docks on rear facades.
- Socket seed 4: valley/hip flashing corners meet in small vertical pin-points (Blender tile trim).

## Acceptance

- [ ] GLB textures get max anisotropy and mipmaps after load; no moiré on roofs or walls in the 10-seed sheets
- [ ] Every exterior facade of 2 or more bays has at least one window or entrance per floor (test)
- [ ] Loading docks only on rear/service facades in the volume editor
- [ ] Flashing corner pin-points trimmed in the socket tiles (Blender)
- [ ] 10-seed contact sheets for both demos re-rendered; package tests pass

## Comments
