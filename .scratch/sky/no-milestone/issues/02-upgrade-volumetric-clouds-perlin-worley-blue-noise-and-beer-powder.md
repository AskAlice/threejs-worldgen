# 02: Upgrade sky volumetric clouds to 3D Perlin-Worley detail, blue-noise ray jitter & Beer-Powder lighting

**What to build:** Replace coarse 3-octave Perlin clouds and un-jittered 24-step raymarching in `packages/sky/src/clouds.ts` with tileable 3D Perlin-Worley cauliflower erosion, IGN/blue-noise ray-start dithering, dual-lobe Henyey-Greenstein + Beer-Powder multiple scattering, and low-step cloud inclusion in `DayNight` IBL.

**Priority:** P1
**Photorealism Audit:** `threejs-sky` (`sky.ts`: 4.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Volumetric clouds use tileable 3D Perlin-Worley base shape + high-freq Worley curl erosion, producing natural cauliflower cumulus edges without metaball blobbiness
- [ ] Raymarch start offsets use screen-space blue-noise / IGN jitter to eliminate 24-step horizontal slicing artifacts
- [ ] Lighting evaluates dual-lobe Henyey-Greenstein (`g1 ~ 0.78`, `g2 ~ -0.25`) + Beer-Powder multi-scattering approximation (`exp(-tau) * (1 - exp(-2 * tau))`) and includes low-step clouds in `DayNight.envScene` IBL (`day-night.ts:258`)
- [ ] `threejs-sky` cloud unit tests (`cloudDensity`, `cloudPhase`, `sunTransmittance`, etc.) pass

## Visual Defects / Root Cause
- `packages/sky/src/clouds.ts:282-285,323-355,400-440` evaluates 3-octave Perlin + 1-octave noise with fixed 24 steps over `120 km` and no ray jitter (causing slicing layers), uses single-lobe HG (`g=0.6`) with no Beer-Powder multi-scattering, casts no ground shadow projection, and is omitted from `DayNight`'s environment cubemap (`packages/sky/src/day-night.ts:258`).

## Implementation
- `packages/sky/src/clouds.ts`: Pre-bake a compact tileable `64^3` (or `96^3`) 3D Perlin-Worley `Data3DTexture`, add screen-space IGN jitter to march start `t`, upgrade lighting to dual-lobe HG + Beer-Powder octave approximation, and expose cloud-transmittance helper.
- `packages/sky/src/day-night.ts`: Render a fast low-step cloud shell into `envScene` during PMREM updates so overcast vs clear skies shift IBL color temperature accurately.
