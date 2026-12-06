# 03: Tighten starfield PSF, warp Milky Way dust lanes, refine orbital night lights & upgrade sky demo terrain

**What to build:** Eliminate bloated night polka-dot stars and smooth 20 km orange orbital blobs in `packages/sky/src/`, add filamentary dust lanes to the Milky Way and Hillaire multi-scattering to `atmosphere.ts`, and replace the bare sine-wave green slab + grey box in `example/sky/vanilla/sky.ts` with `WorldTerrain`.

**Priority:** P1
**Photorealism Audit:** `threejs-sky` (`sky.ts`: 4.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Night views in `sky.html` render crisp 1–2 px pinpoint stars without `autoExposure` / bloom turning stars into swollen discs
- [ ] `milkyWayNode` shows filamentary domain-warped dust lanes and fine star-cloud grain rather than smooth gradient bands
- [ ] Orbital planet views in `sky` display fine coastal/filament city-light networks (instead of 20 km smooth blobs) plus Hillaire multiple-scattering zenith/twilight warmth
- [ ] `example/sky/vanilla/sky.ts` showcases `WorldTerrain` + water patch instead of a sine-wave `PlaneGeometry` and grey `BoxGeometry` monolith

## Visual Defects / Root Cause
- **Polka-dot stars:** `packages/sky/src/stars.ts:153,185,232` combines `l0` (`cells: 48`), `length(fwidth(cel))`, and `DayNight` `autoExposure` (`8x`) + bloom, blowing stars up into soft circular discs.
- **Smudgy Milky Way & 20 km orbital blobs:** `packages/sky/src/milky-way.ts:118-122` lacks warped dust filaments; `packages/sky/src/night-lights.ts:138-167` renders wide gaussian orange blotches; `packages/sky/src/atmosphere.ts` lacks multiple scattering and draws orbital `hitsGround` as a flat `#2c3b2e` Lambert ball.
- **Toy ground:** `example/sky/vanilla/sky.ts:37-52` uses a 3-sine `PlaneGeometry` (`#4d6b3a`) + `BoxGeometry(4, 18, 1)`.

## Implementation
- `packages/sky/src/stars.ts` & `packages/sky/src/day-night.ts`: Tighten Gaussian PSF (`px * 0.35`, bump `l0` cells `48 -> 96`, clamp bright core radius) and attenuate star emissive gain as `autoExposure` rises at night.
- `packages/sky/src/milky-way.ts`: Add domain-warped dark dust lanes and high-frequency starfield grain.
- `packages/sky/src/night-lights.ts`: Sharpen procedural urban filaments & coastal hierarchy (or wire `generatePlanetPopulation` where applicable).
- `packages/sky/src/atmosphere.ts` & `scattering.ts`: Add Hillaire isotropic multiple-scattering term (`f_ms`) shared across `sky` and `weathering`.
- `example/sky/vanilla/sky.ts`: Replace bare green sine slab and grey box with `WorldTerrain` + water patch.
