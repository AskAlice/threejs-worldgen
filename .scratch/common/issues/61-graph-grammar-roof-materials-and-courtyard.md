# 61: Graph-grammar buildings: untextured roof shell, courtyard preset without courtyard

**Status:** open
**Blocked by:** none
**Found:** 2026-12-06, coordinator review of ticket 44 screenshots
**Files:** `packages/wave-function-collapse/src/grammar/model.ts`, `packages/wave-function-collapse/src/grammar/examples.ts`, `packages/wave-function-collapse/src/grammar/derivation.ts`

## Problem

- `GraphGrammarModel` shell roofs are flat untextured colours: mansard/hip caps a uniform blue-grey, flat roofs a plain light-grey membrane, stepped-tower decks flat tan. Reads as CG next to the textured tile facades (photorealism bar: MSFS-2020 / NASA photo).
- `courtyard-house` seed 19 stops after 1 derivation step: 4 vertices, 1 face, a plain box with no courtyard.

## Acceptance

- [ ] Roof shell uses textured PBR materials (slate/standing-seam for mansard and hip, gravel or membrane matched to the tileset `rflat_s` look for flat roofs), with the `KHR_materials_variants` palettes
- [ ] `courtyard-house` gives an inner courtyard on at least 9 of 10 seeds (test)
- [ ] Screenshots of all 5 presets via one headless Chrome run; package tests pass

## Comments
