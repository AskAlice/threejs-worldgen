# 30: Recapture clean chrome-free landing & OG screenshots across all upgraded demos

**What to build:** Once P0/P1 photorealism fixes land across packages, recapture every stale, UI-cluttered, or low-photorealism image under `landing/media/` (`biomes`, `water`, `sky`, `weathering`, `city`, `population`, `props`, `vehicles`, `scatter`, `trees`, `grass`, `corn`, `heightfield`, `fauna`, `particles`, `worldgen`, and `og`) cleanly without HUD/GUI overlays.

**Priority:** P2
**Photorealism Audit:** All showcase galleries (`landing/media/**`)
**Blocked by:** Package P0/P1 visual & rendering tickets across `biomes`, `water`, `weathering`, `sky`, `city`, `props`, `vehicles`, `scatter`, `trees`, `grass`, `heightfield`, `fauna`, `particles`, `worldgen`, and `common` #28–#29.
**Status:** ready-for-agent

- [ ] Every card & detail image across `landing/media/{biomes,water,sky,weathering,city,population,props,vehicles,grass,corn,scatter,trees,heightfield,fauna,particles,worldgen,og}/*.jpg` reflects current WebGPU visuals (replacing pre-fix screenshots like old `weathering/rain.jpg` HUD chrome or reused `grass` thumbnails on `heightfield`)
- [ ] All captured frames have zero accidental GUI/HUD overlays unless intentionally framing a showcase mode
- [ ] Every capture is visually verified at >= 7.5/10 photorealism with zero WebGPU/WebGL console errors; `landing/build.mjs` and `landing/check.mjs` pass cleanly

## Visual Defects / Root Cause
- Many `landing/media/**` JPEGs predate major shader improvements (e.g., `biomes/{hero,horizon,mountains,thumb}.jpg`, `weathering/*`, `water/*`, `sky/*`), contain HUD text (`weathering/rain.jpg`), show 85% blank void (`population/*`), or reuse another package's shots (`heightfield`).

## Implementation
- Run automated clean headless captures once package fixes land, verify each shot visually, update manifest/gallery image references if any new particle/world thumbnails are added, and rebuild/verify the static site (`npm run build:site` or `node landing/build.mjs && node landing/check.mjs`).

## Related
- #29, scatter #28, biomes #30
