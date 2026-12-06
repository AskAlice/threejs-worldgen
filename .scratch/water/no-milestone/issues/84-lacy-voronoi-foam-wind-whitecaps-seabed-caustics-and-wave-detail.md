# 84: Upgrade shore foam to lacy cellular patterns, wind-streaked whitecaps, caustics & anti-striped waves

**What to build:** Replace opaque ribbon shore foam and circular whitecap blobs in `packages/water/src/material.ts` with multi-octave lacy cellular foam, wind-aligned spume streaks, underwater Voronoi caustics, and capillary wave variation that breaks periodic 12-wave horizon striping.

**Priority:** P1
**Photorealism Audit:** `threejs-water` (4.0/10 standalone / 7.5/10 @ 9 km)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Shoreline foam (`material.ts:945-955`) uses a cellular lacy pattern whose alpha drops cleanly to `0` in gaps, revealing wet/refracted shallow beds underneath
- [ ] Storm whitecaps elongate along `u.detailDirection` (wind) with realistic multi-scale froth rather than circular polka-dot blobs
- [ ] Shallow submerged beds receive depth- and sun-attenuated animated Voronoi caustics plus subtle wet-sand bank darkening
- [ ] Open ocean views show reduced periodic diagonal Gerstner striping across mid-far ranges; all `foam.test.ts` and `shoreline.test.ts` assertions pass

## Visual Defects / Root Cause
- `packages/water/src/material.ts:948` multiplies shore foam by `mix(0.55, 1, foamNoise)`, preventing foam alpha from dropping below 55% and creating a rubbery white contour along beaches.
- `packages/water/src/material.ts:721` computes whitecap breakup from single-octave low-frequency noise (`detailScale * 3`), creating dotted circular crests in storm scenes.
- `packages/water/src/waves.ts:5` (`MAX_WAVES = 16`, default `count = 12`) yields visible repeating parallel wave stripes toward the horizon.

## Implementation
- `packages/water/src/material.ts`: Build a 2-octave cellular/Voronoi web mask for `shore` foam allowing `0` coverage inside bubble pockets; warp storm `whitecap` breakup anisotropically along `u.detailDirection`; project dual-layer scrolling caustics into `behind` attenuated by `exp(-depth * ...) * sunUp`; add a 3rd high-frequency capillary ripple layer / procedural normal cascade in open water to disrupt regular Gerstner bands.
- `packages/water/src/waves.ts`: Tune default directional spread / wavelength spacing (preserving determinism & wave tests) to minimize periodic moiré stripes.

## Related
- #81
