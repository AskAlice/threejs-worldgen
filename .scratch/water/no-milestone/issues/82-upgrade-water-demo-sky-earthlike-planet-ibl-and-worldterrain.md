# 82: Upgrade water demo to physical sky/atmosphere, earthLike planet, IBL reflections & WorldTerrain

**What to build:** Replace the flat `#9cc4e4` background, vertex-colored square terrain slab, `ACESFilmicToneMapping`, and null environment reflections in `example/water/vanilla/water.ts` with `AgXToneMapping`, physical `Sky` / `WeatherAtmosphere`, `earthLike` planet maps, live sky IBL, and `WorldTerrain`.

**Priority:** P0
**Photorealism Audit:** `threejs-water` (`example/water/vanilla/water.ts`: 4.0/10 standalone demo vs 7.5/10 in integrated biomes)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `water.html?planet` renders black space, tight Rayleigh limb, clouds, and `earthLike` continents/bathymetry (no flat baby-blue `#9cc4e4` backdrop)
- [ ] Flat/coastal views pass live sky PMREM `environment` to `Ocean`, `Rivers`, and `Lakes` so water reflects sky and clouds realistically
- [ ] `storm` preset synchronizes overcast dark storm clouds, higher wind waves, and dim diffuse lighting instead of bright sunny skies
- [ ] `threejs-water` tests, `check:options`, typecheck, and headless browser checks pass

## Visual Defects / Root Cause
- `example/water/vanilla/water.ts:30-63, 230-276` has not been updated alongside the core library: it uses `ACESFilmicToneMapping`, flat `#9cc4e4` `scene.background` (even in `?planet` mode), hard `if/else` vertex colors on a coarse square `192×192` mesh with sharp 90° table-edge cutoffs (`?planet` uses small 6 km continents on a bare icosahedron), and `environment: null` for all water surfaces.

## Implementation
- `example/water/vanilla/water.ts`: Switch renderer to `AgXToneMapping`; integrate `threejs-sky` (`Sky` + live PMREM `environment` passed into `Ocean`/`Rivers`/`Lakes`) for flat/coastal scenes; integrate `earthLike` + `bakePlanetMaps` + `WeatherAtmosphere` + `WeatherClouds` for `?planet`; replace coarse `buildTerrain` / `buildPlanet` with `WorldTerrain` (or smooth textured/noise-blended coastal geometry); wire `storm` preset to darken sky/clouds alongside waves and whitecaps.

## Related
- #81, common #01, common #04, biomes #83
