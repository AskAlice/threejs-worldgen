# 151: Grass and sedge show under the pond water at pond margins

**Status:** in-progress
**Blocked by:** None (can start immediately)

Found by [126](126-edge-riparian-dry-flora.md). On the scatter page
(`scatter/vanilla/scatter.html?worldseed=11&sun=28,50&clean&shot=gate&cam=-1294,3,80,-1264,0.5,80`), grass tufts
(ambient grass and/or 126's sedge) appear standing inside the pond near its west shore, several metres out from the
waterline. Shot: `~/.cache/threejs-worldgen-coord/shots/forest-126/after/` (the `cam=-1294…` file).

What was checked: the vegetation rules drop small plants where `elevation ≤ waterLevel + 0.5`, and the sample's
`waterLevel` agrees with `world.wetlandAt(x, z).pond` (minus the globe drop): over the pond's 120 m box, 4083 points
are below the pond level, and only 21 of them (≤ 1 cm deep) report no `waterLevel`. So the rule and the sample agree;
the mismatch is between where the plants stand and where the water is drawn. Suspects, not checked: the terrain
mesh near the camera sits lower than `world.sample(…).elevation` on the steep pond bank (LOD), or the pond quads
(`Rivers`, flat over whole 16 m squares) are drawn above `waterLevel`.

## Acceptance

- [x] Cause named (terrain mesh height vs sample height on the bank, or the pond quad height, at the shot's points)
- [ ] No grass or sedge drawn under pond water in that shot, and none culled on dry shore

## Comments

- **2026-12-26** — This is the radial placement error from [152](152-placement-off-the-ground-on-high-slopes-far-out.md).
  At the west bank field point (−1285, 80), the ground reads 256.52 m and is dry. The terrain and pond meshes
  raise their lattice points along the planet's radius. The raised bank sits about 2.82 m farther west, while
  grass and scatter used the base sphere's horizontal coordinates. This puts their roots over the pond.
  Both scatter demos now project grass and scatter after sampling, so the dry bank keeps its plants and
  lily pads follow the same projection as the water. Grass bounds include the shifted roots. Shared world
  placements outside these demos and other packages remain in 152.
- **Regression** — The seed-11 west-bank fixture in `example/scatter-rules.test.ts` builds a grass field
  and a sedge tile both ways. Before projection, 115 of 461 grass roots and 7 of 29 sedge roots in the
  shoreline window lay over water. With projection the same plants all sit on the original dry ground,
  within 1 mm horizontally in field coordinates. All 140 grass, scatter, heightfield and scatter-rule
  tests passed. Visual confirmation of the requested camera view remains pending.
- **2026-12-26** — The WebGPU probe returned no adapter on WSL. A WebGL retry at 800 × 450 using
  SwiftShader with impostors disabled was still generating trees after 282 seconds. Neither attempt
  produced a usable comparison. The production page needs verification with hardware acceleration.
