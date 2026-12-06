# 02: Implement missing world.html combined multi-package showcase demo

**What to build:** Create the missing `example/world.html` and `example/worldgen/vanilla/world.ts` referenced by `example/demos.html:62` composing `WorldTerrain`, `Sky`, `threejs-water`, `Scatter`/`Trees`/`Grass`, `Fauna`, and `Weather` on a single shared seed with `AgXToneMapping` and camera showcase presets.

**Priority:** P0
**Photorealism Audit:** `threejs-worldgen` (`demos.html` / `world.html`: 3.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `example/world.html` renders a working, chrome-clean combined showcase composing terrain, ocean/rivers, atmosphere/clouds, scattered trees/grass, fauna, and live weather from a single seed with `AgXToneMapping`
- [ ] Camera showcase presets showcase coastal vista, forest valley, river bank, and orbital panorama smoothly without streaming stalls
- [ ] `example/demos.html` links directly to active `world.html` (no dimmed "in progress" badge or placeholder redirect)
- [ ] Workspace build, `check:options`, and headless browser verification pass with zero console errors

## Visual Defects / Root Cause
- `example/demos.html:62` lists `threejs-worldgen` pointing to `world.html` with `thumb: null`, while `example/world.html` does not exist yet on disk (leaving the flagship multi-package showcase absent).

## Implementation
- `example/world.html` & `example/worldgen/vanilla/world.ts`: Compose `World` (`earthLike` or temperate region), `WorldTerrain`, `Sky` / `WeatherAtmosphere` + `WeatherClouds`, `Ocean` + `Rivers`, `Scatter` + `Trees` + `Grass`, `Fauna`, and `Rain`/`Lightning` on one seed with `AgXToneMapping` and showcase view presets.
- `example/demos.html`: Wire active card & captured thumbnail.

## Related
- #29, biomes #09
