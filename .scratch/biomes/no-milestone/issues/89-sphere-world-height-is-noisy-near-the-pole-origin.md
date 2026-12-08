# 89: Sphere world height is noisy near the pole origin

**Status:** needs-triage

**Blocked by:** None (can start immediately).

On a sphere world whose render origin is the north pole (`origin: [90, 0]`, the demo globe of
`example/shared/globe.ts`), `World.height(x, z)` gets rough at millimetre scale near the origin, and the roughness grows
like 1/r towards it. Found by the ragdoll demo (common 16): a ragdoll dropped at the origin was launched by contacts
that met a different ground height every substep. The rendered terrain mesh is too coarse to show it.

Measured with `createGlobeWorld({ seed: 11 })` (no flat pad), largest height change between samples 2 mm apart:

| distance from the origin | 0.1 m | 0.5 m | 1 m | 2 m | 5 m | 20 m | 100 m |
|---|---|---|---|---|---|---|---|
| jump per 2 mm | 14 cm | 2.3 cm | 1.3 cm | 6 mm | 2 mm | 0.6 mm | 0.5 mm |

At 0.03 m from the origin, heights swing between 17.13 m and 17.22 m for 1 mm steps (17.74 m at the origin itself).
Likely a noise term evaluated in latitude/longitude, which pinches at the pole. Demos with a `flatPad` hide it, and the
ragdoll demo now drops 40 m from the origin and samples the ground on a 10 cm grid.

- [ ] Find the term that pinches at the pole and evaluate it in 3D (or another pole-free parametrisation)
- [ ] Within 5 m of the pole origin, height changes between samples 2 mm apart are no larger than they are 100 m out
- [ ] A test pins it (the table above as the check)

## Comments
