# 29: Complete demo index with particles & MPM sandboxes, remove blank thumbs & lighten OG scrim

**What to build:** Add all 5 `threejs-particles` / MPM sandboxes (vanilla + R3F) to `example/demos.html`, update `threejs-fauna` copy to mention birds & world mode, replace `thumb: null` blanks (`world.html`, `gallery.html`), and soften the heavy dark left-half gradient scrim in `landing/og.mjs:79` on `landing/media/og/home.jpg`.

**Priority:** P0
**Photorealism Audit:** `demos.html` & `landing/og.mjs` (`example/demos.html` / `landing/media/og/home.jpg`: 3.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `example/demos.html` lists `particles`, `mpm`, `mpm-snow`, `mpm-water`, and `mpm-lava` (vanilla + R3F links) with genuine non-blank thumbnails
- [ ] `threejs-worldgen` (`world.html`) and `threejs-worldgen · gallery` (`gallery.html`) use captured thumbnails instead of `thumb: null` gradient placeholders, and `threejs-fauna` description covers fish schools, birds & world rivers
- [ ] `landing/og.mjs:79` replaces the aggressive left-half black scrim (`rgba(8,12,10,.92)` to `.70` across 50%) with a localized soft radial backdrop behind title text so left-side mosaic tiles read clearly
- [ ] `npm run check:manifests`, `landing/check.mjs`, and demo index browser check pass with zero broken thumbnails or 404s

## Visual Defects / Root Cause
- `example/demos.html:37-66` omits all 5 `threejs-particles`/MPM sandboxes (`mpm-lava` and `mpm-water` are currently the repo's highest-scoring non-planet demos!), shows `thumb: null` blanks for `world.html` and `gallery.html`, and labels `threejs-fauna` as `"Procedural fish schools"` only.
- `landing/og.mjs:79` covers the left 50% of `landing/media/og/home.jpg` with an opaque black fade, pairing dark half-obscured tiles with dated toy renders.

## Implementation
- `example/demos.html`: Add `particles`, `mpm`, `mpm-snow`, `mpm-water`, `mpm-lava` cards with vanilla + R3F URLs, update `fauna` summary, and wire thumbnails for `particles/*`, `world.html`, and `gallery.html`.
- `landing/og.mjs`: Narrow the title scrim strictly behind typography and refresh `landing/media/og/home.jpg` mosaic tiles with highest-photorealism shots.
