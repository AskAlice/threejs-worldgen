# 02: Fix grazing-angle facade window stippling, panel joint aliasing & roof glazing metalness

**What to build:** Replace 1D vertical `fwidth(v)` anti-aliasing in `packages/city/src/facade-material.ts` with anisotropic horizontal/vertical (`fwidth(wuv.x)` & `fwidth(v)`) separable window/frame filtering plus area-weighted prefiltering, add `fwidth` fade to concrete `panel` joints, fix `bond()` horizontal AA, and match roof glazing metalness to dielectric glass.

**Priority:** P0
**Photorealism Audit:** `threejs-city` (`city-street-zoom.png`: 5.5/10 NEEDS FIX)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Oblique close-up street captures (`city-street-zoom`, `>200 at full detail`) show crisp, continuous upper-floor window panes down every building facade with zero vertical dashed stippling
- [ ] White concrete/panel buildings (`mat === 4`) show clean seams up close and smoothly fade at grazing angles without black pixel confetti
- [ ] `bond()` in `packages/city/src/shader-utils.ts` and `createRoofMaterial` glazing (`metalness: 0.06`) avoid horizontal masonry shimmer and dark metallic roof skylights
- [ ] `packages/city` tests, typecheck, and headless browser QA pass

## Visual Defects / Root Cause
- **1D `fwidth` aliasing (`city-street-zoom.png`):** `packages/city/src/facade-material.ts:259` uses `aa = fwidth(v).add(0.003)` (vertical derivative only), completely ignoring horizontal `fwidth(wuv.x)` which is 10–30× larger on obliquely viewed facades along streets. As a result `dx` and vertical `mullion` (`:265-267`) break into jagged vertical dashes while `ring` (`:264`) swells over narrow glass panes.
- **Unfiltered `panel` joints:** `facade-material.ts:285-288` (`mat === 4`) draws 2 cm panel seams without any `fwidth` fadeout, creating black speckle confetti on white buildings.
- **Masonry & roof glazing:** `packages/city/src/shader-utils.ts:22` (`bond()`) checks only `fwidth(v).div(h)` (`fwidth(u).div(w)` ignored), and `facade-material.ts:397` leaves roof glazing `metalness: 0.6`.

## Implementation
- `packages/city/src/facade-material.ts:256-290,397`: Compute `aax = max(fwidth(wuv.x), 0.003)` and `aay = max(fwidth(v), 0.003)` in continuous space (`wuv.x`, `v`); evaluate separable `winX` (`dx`, `aax`) * `winY` (`dy`, `aay`), fade `frame`/`mullion` smoothly above `frameW * 0.5`, blend sub-pixel bay grids toward area-weighted average `(wall, glass)` when `aax / bayW > 0.35`, multiply `panel` by horizontal/vertical `fwidth` fadeout, and set roof glazing metalness `0.06`.
- `packages/city/src/shader-utils.ts:14-24`: Update `bond()` fade using `max(fwidth(u).div(w), fwidth(v).div(h))`.
