# 140: White band on the ground far from the demo origin

**Status:** in-progress
**Blocked by:** [113 — Canopy shading at distance (T4)](113-canopy-shading-at-distance.md)

Found while shooting [123 — Corridors and land use](123-corridors-and-land-use.md). On the scatter sandbox
(`scatter/vanilla/scatter.html?worldseed=11&sun=28,50`), about 17.5 km from the origin of the demo globe, the ground
30–150 m from a ground-level camera reads as a pale white-blue band: the grass between the trees there looks
washed out. Near the origin, the same camera height and sun give normal ground. The shot is
`~/.cache/threejs-worldgen-coord/shots/forest-123/vanilla/rail-ground.png`, with
`cam=16583.1,-1253.1,-5929.6,16542.7,-1253.9,-6084.3`.

Ruled out:
- **Snow.** The site is temperate deciduous forest, 18 °C (the snow temperature is −3 °C).
- **Altitude in the demo fog.** The demo fog works from altitude over the sphere, not local y, and here the local y
  is about −1250 m because of curvature.

Still suspect: anything that compares local `y` with sea level (`seaLevel` is −12) or the water level in the
terrain or ground materials. Local `y` is below sea level everywhere more than about 1.5 km from the origin of this
120 km globe.

## Acceptance

- [ ] The cause is found, and ground 17 km out looks like ground near the origin in the same light (shots)
- [ ] Gate 110 passes

## Comments

- **2026-12-13** — After the `createCityUniforms` fix (`762cb473`), the farm fields and roads in that view shade
  normally; only the terrain around them reads pale. That points at the terrain material rather than city meshes or fog.
- **2026-12-13** — Triaged by the forest coordinator: ready-for-agent, blocked by [113](113-canopy-shading-at-distance.md).
  The likely cause is in the terrain material, which 113 is changing right now (canopy shading); take this after 113
  lands so the two don't collide, and re-shoot first in case 113 changes the look.
- **2026-12-13** — Unblocked by 113 (done, `1af2856a`). Claimed by the forest coordinator; one delegated agent takes 140 first, then 128
  (both touch the terrain material).
- **2026-12-14** — Cause found: not the terrain material and not the fog. `LocalFrame` (`packages/biomes/src/world.ts`)
  read the ground on the radial through the tangent-plane point (x, 0, z). That radial meets the sphere nearer the
  origin than render (x, z), and the terrain mesh is the true sphere. Everything placed at `(x, height(x, z), z)`
  therefore floated by about d⁴ / 2R³: 0.2 m at 5 km, 3 m at 10 km, and 25 m at the 140 view (17.6 km on the 120 km
  demo globe). The grass, the trees and the camera itself floated there, over terrain hundreds of metres away that the
  fog correctly hazed: that was the pale band. How it was found:
  - In-page TSL probes (shots in `shots/forest-140/fogdbg`, `fogbands`, `fogbands2`) showed the fog node reads the right
    `positionWorld` and camera.
  - The ground in the band was more than 500 m from the camera, while the grass blades read under 50 m.
  - An offline frame check: camera radial altitude 45.8 m, terrain y below it −1281.4, `height()` −1255.6.
- **2026-12-14** — Fixed on main:
  - `14a5a432` gates grass by height over the sphere, not local y. The scatter and fauna `minAltitude` compared local y
    with sea level and culled all grass more than about 1.5 km out.
  - `46aa0760` is the frame fix:
    - `basePoint(x, z)` is now the radial through the base sphere straight below (x, z), at tangent point
      (x, z)·R/√(R² − d²). The new `localOf(p)` is its inverse.
    - `localHeight` is the exact shell height √((R + e)² − d²) − R, exact for sea and lake levels.
    - Every gnomonic chart user moved with it: cover grid, canopy shader and its CPU mirror, `creekLocal`,
      `HexGrid.toLocal`, and the demo `globeDrop`.
  - `757df24e` fixes three latent city bugs that the shifted data exposed in tests:
    - two creeks a few metres apart got only one crossing;
    - a road edge over a creek running beside it dipped under the water;
    - an overlay ribbon dipped into a prism whose edge the boundary search missed.
- **2026-12-14** — Numbers. Placement error against the rendered sphere on the demo globe (4000 random points per disc):

  | Within | Mean before | Mean after | Max before | Max after |
  |---|---|---|---|---|
  | 2 km | 0.19 m | 0.20 m | 14.4 m | 15.4 m |
  | 20 km | 31.6 m | 3.1 m | 357 m | 113 m |

  At the 140 view the error is 25 m before and 0.04 m after. What is left is slope × d·h/R on high, steep ground, the
  same size as before within about 8 km: filed as [152](152-placement-off-the-ground-on-high-slopes-far-out.md).

  Checks: node test in `packages/biomes/test/world.test.ts`; `npm test` 1015/1015 on the pushed tree; tsc and biome
  clean. Shots and gate to follow. Also filed while ruling out the fog:
  [153 — Demo fog too thick between 2 and 9.5 km up](153-demo-fog-too-thick-between-2-and-9-km-up.md).
