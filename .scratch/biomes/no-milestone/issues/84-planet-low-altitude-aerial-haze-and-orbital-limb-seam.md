# 84: Fix 0–1.2 km planet aerial-haze dead zone, orbital limb seam & 9 km cloud veil

**What to build:** Bridge ground fog into `WeatherAtmosphere.aerialVeil` across 0–1.5 km altitude, align `WeatherAtmosphere` ground/solid limb radii to eliminate the subtle double-rim seam, soften heavy low-altitude clouds on aerial views, and remove the faint 1 px diagonal sunglint hairline.

**Priority:** P0
**Photorealism Audit:** `threejs-biomes` (`terrain.ts`: 7.5/10 overall; 9.0/10 orbit, 7.5/10 @ 9 km)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Coastal and mountain planet views (`terrain.ts?view=coast`, `?view=aerial`) display smooth atmospheric distance haze across 0–1.5 km with zero fog dead zone
- [ ] Orbital planet renders (`?view=orbit`) show a single smooth continuous Rayleigh limb with no inner double-rim seam
- [ ] Pass `9 km` ocean sunglint renders cleanly with zero diagonal 1 px hairline and >50% clear coastline/ocean framing
- [ ] `threejs-biomes` and `threejs-weathering` tests, typecheck, and visual verification pass with zero console errors

## Visual Defects / Root Cause
- **0–1.2 km haze dead zone:** `example/biomes/vanilla/terrain.ts:484-487` sets `scene.fog.density = 0` whenever `planet && atmosphere.options.enabled`, while `packages/weathering/src/atmosphere.ts:484` fades `aerialVeil` out below `H * 0.55` (`1210 m`), leaving low-altitude landscapes completely dry of aerial perspective.
- **Double-rim limb seam:** `WeatherAtmosphere.createAerialMaterial` (`packages/weathering/src/atmosphere.ts:489-491`) masks at `rSolid = R * 0.996` while `createSkyMaterial` (`L352, L371`) truncates at `R_core = R * 0.985` with `AdditiveBlending`, leaving a subtle inner edge ring along the sunlit limb.
- **Heavy cloud veil & glint hairline:** At 4.4 km camera altitude (`?view=aerial`), the 1800 m cloud deck can blanket ~80% of the viewport; bottom-right ocean sunglint occasionally shows a thin 1 px diagonal seam line.

## Implementation
- `example/biomes/vanilla/terrain.ts`: Blend Rayleigh-tinted ground `scene.fog` smoothly across altitude `0 -> H * 1.1` as `aerialVeil` fades in, slightly dial `fronts.coverage` / `clouds.coverage` for clear aerial/day framing, and refine the `aerial` coast selection.
- `packages/weathering/src/atmosphere.ts`: Align `R_core` and `rSolid` crossfade radii and smoothstep widths so `aerialVeil` and `skyDome` blend seamlessly across the horizon.
- `packages/water/src/material.ts` / `packages/weathering/src/clouds.ts`: Investigate and remove the 1 px diagonal hairline in bottom-right ocean sunglint (radial ring seam vs cloud UV seam).

## Related
- #79, #83
