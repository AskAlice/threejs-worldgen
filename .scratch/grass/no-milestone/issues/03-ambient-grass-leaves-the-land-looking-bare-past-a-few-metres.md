# 03: Ambient grass leaves the land looking bare past a few metres

**What to build:** The `detail: 'ambient'` grass tier (used as universal ground cover by ~10 demos: water, city,
scatter, vehicles, fauna, heightfield, biomes terrain, particles stage…) thins so fast that land reads as bare dirt
with scattered single blades beyond ~6 m. `AMBIENT_LODS` in `packages/grass/src/grass-settings.ts` drop to 35 % at
16 m, 10 % at 38 m and 2 % at 80 m, on top of a 0.4× ambient density scale, and the shader's width compensation is
capped at 2.8× (`packages/grass/src/material.ts`, `widthCompensation`), so far coverage falls to ~5 %. Make grass
read as continuous cover over grassy land at every distance, without regressing fps.

**Blocked by:** None (can start immediately). Coordinate with grass #01 (mid-distance LOD peppering) — same files.

**Status:** ready-for-agent

## Acceptance

- [ ] In the `water.html` coast view, grassy land reads as grass cover (not dirt with sparse blades) from the
      foreground to the scatter/grass max distance; before/after screenshots linked in Comments
- [ ] The same holds in at least city, scatter, vehicles and fauna demos (screenshots), with no "peppering" or
      dark-dot artefacts at mid distance (grass #01 rule)
- [ ] Every demo using ambient grass stays >= 30 fps (target 60) on WebGPU and `?webgl`; before/after fps recorded
- [ ] Cover comes from the cheapest mechanism that works — e.g. denser mid LODs, a higher far width-compensation
      cap, and/or terrain ground tinted toward the grass colour where grass coverage is high — with a unit test for
      any changed LOD/density maths in `packages/grass/test/`
- [ ] `npm run typecheck && npm test && npm run check:options` pass

## Comments

- **2026-12-08** — Reported by Alice from a `water.html` coast-view screenshot: "make the grass cover the land more".
  The same screenshot's tiny boat is water #83 (resolved).
