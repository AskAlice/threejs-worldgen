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
