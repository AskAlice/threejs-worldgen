# 03: Add distant layered rain-shaft curtains, jagged snowflake breakup & wildfire HDR/multi-light tuning

**What to build:** Give heavy rain/blizzards atmospheric distance depth beyond the 80 m particle box (`packages/weathering/src/precipitation.ts`) and tune wildfire flame HDR core radiance and multi-point lighting (`fire-render.ts`).

**Priority:** P2
**Photorealism Audit:** `threejs-weathering` (`weathering.ts`: 5.8/10 overall; ~5.0/10 ground)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Heavy precipitation spawns 2–3 layered translucent scrolling rain/spindrift curtain shells beyond 40 m so storms feel genuinely dense and foggy
- [ ] Snowflakes use subtle noise edge erosion rather than flat circular discs
- [ ] Wildfire flame HDR intensity (`DEFAULT_WILDFIRE_LOOK.flames.intensity`) and multi-point fire-front lights illuminate nearby trunks/smoke with warm core-to-crimson rolloff under AgX
- [ ] `threejs-weathering` tests and options coverage pass

## Visual Defects / Root Cause
- `packages/weathering/src/precipitation.ts:365-432` confines drops/flakes to a single 80 m local volume with no distant atmospheric rain shafts, and renders snowflakes as round discs.
- `packages/weathering/src/fire-render.ts:158, 459-466` defaults `flames.intensity` to `0.45` (too dim for bright incandescent core bloom under AgX) and illuminates from a single centroid `PointLight` even on long advancing fire fronts.

## Implementation
- `packages/weathering/src/precipitation.ts`: Add 2–3 camera-following translucent animated rain/fog curtain cylinders fading cleanly with precipitation rate and wind direction; perturb snowflake radial SDF with low-freq noise.
- `packages/weathering/src/fire-render.ts`: Raise `DEFAULT_WILDFIRE_LOOK.flames.intensity` (~`1.35`) and add 2–3 perimeter point lights distributed along active flaming segments.
