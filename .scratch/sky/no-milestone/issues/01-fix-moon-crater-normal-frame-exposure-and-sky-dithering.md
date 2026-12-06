# 01: Fix Moon crater normal coordinate frame, multi-scale crater relief, daylight exposure & sky dithering

**What to build:** Transform lunar crater gradients properly between body frame and render space in `packages/sky/src/moon.ts`, add multi-scale flat-floored crater morphology and calibrated daytime luminance, and add triangular dithering in `packages/sky/src/atmosphere.ts` to eliminate 8-bit sky gradient banding.

**Priority:** P0
**Photorealism Audit:** `threejs-sky` (`sky.ts`: 4.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Lunar crater bump gradients evaluate 3D tangent-plane derivatives rotated cleanly from Moon body coordinates into render space (`transpose(u.moonMatrix)`) or evaluate shading in body frame
- [ ] Sunlit lunar surface peak luminance remains below white-clip threshold under `Sky` daylight exposure (showing distinct mare/highland contrast and crisp terminator crater relief instead of a `#ffffff` circle)
- [ ] `skyColorNode` (`packages/sky/src/atmosphere.ts:373`) applies sub-LSB triangular dithering, eliminating visible concentric 8-bit sky banding around twilight/Moon views
- [ ] `threejs-sky` tests, typecheck, and browser QA pass

## Visual Defects / Root Cause
- **Coordinate frame & Y-axis bug:** `packages/sky/src/moon.ts:55-68` samples `craterGrad` in Moon body space (`nb`) with `y = 0` (omitting vertical component) and adds it directly to render-space normal `n` (`n.add(craterGrad)`) without rotating by `transpose(u.moonMatrix)`.
- **Uniform-cone craters & overexposure:** Raw Worley F1 produces inverted cone pits instead of realistic flat-floored raised-rim craters across multiple scales, and `sunlit` radiance (`~1.0–2.1`) + sky additive radiance + bloom clips daytime Moon to `#ffffff`.
- **8-bit sky banding:** `packages/sky/src/atmosphere.ts` writes smooth gradients without dithering (`landing/media/sky/moon.jpg`).

## Implementation
- `packages/sky/src/moon.ts`: Project `u.sunDirection` into body frame with `u.moonMatrix` (or transform finite-difference 3D tangent gradient back via `transpose(u.moonMatrix)`), shape multi-scale Worley F1 into rimmed flat-floored craters + ray ejecta albedo, and calibrate `moonBrightness` against `Sky` luminance.
- `packages/sky/src/atmosphere.ts`: Add screen/direction triangular sub-LSB dithering to `skyColorNode`.
