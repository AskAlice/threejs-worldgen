# 50: Detail WFC facade coherence and the Blender/TS symmetry diff

**What to build:** Ticket 46's detail layer picks subtypes per spot, but the demo facades are incoherent:
- windows aren't aligned per floor;
- window, louver, door and balcony types mix at random on one facade;
- the ground-floor storefront band breaks up.

That coherence is the reason the guide (section 2) puts WFC at the detail layer. Add constraints so each facade run
and floor reads as designed:
- a per-floor or per-facade-run style choice (shared window type and sill height along a floor);
- vertical stacking rules (balconies and fire escapes stack, doors only on the ground floor);
- a continuous storefront band on the street-facing ground floor;
- weights so plain wall and window rhythm dominate.

Once ticket 45 lands, also diff ticket 45's exported `configset.json` symmetry table against the TS `CONFIG_TABLE` in a
test, and load the real GLB configset in the volume-editor demo.

**Files:** `packages/wave-function-collapse/src/volume/**` (mostly `detail-wfc.ts`, `configset.ts`), its tests, and
`example/wave-function-collapse/vanilla/volume-editor.*`

**Blocked by:** 45 (Blender configset, for the diff test and the real assets). Ticket 47 runs in parallel in
`src/react*/**`; don't edit those files.

**Status:** ready-for-agent

## Acceptance

- [ ] Windows on one floor of one facade run share type and sill height; a floor-to-floor rhythm is visible
- [ ] Doors only on the ground floor; balconies and fire escapes stack vertically; the storefront band is continuous
- [ ] Still deterministic per seed; the 64×16×64 solve stays under 1 s and a one-point edit under 16 ms
- [ ] A test diffs ticket 45's `configset.json` symmetry table against `CONFIG_TABLE` (rotation convention: guide
      R (x,z)→(1−z,x) maps to three.js rotation.y = −π/2; ticket 42's contract rot +1 = +π/2)
- [ ] The demo loads the real configset and GLBs from 45; screenshot via one short-lived headless Chrome
- [ ] Package tests, typecheck, build and biome pass; coordinator photorealism review before commit

## Comments

- 2026-12-06: Filed from the coordinator's review of ticket 46's demo screenshot.
