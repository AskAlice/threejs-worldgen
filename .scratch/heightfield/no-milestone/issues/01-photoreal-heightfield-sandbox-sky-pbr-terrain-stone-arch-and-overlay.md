# 01: Upgrade heightfield sandbox with SkyMesh IBL, shadows, triplanar PBR terrain, stone arch & survey overlay

**What to build:** Transform `example/heightfield/` from an unlit floating `#7d8659` slab with raw box/torus primitives and 9,216 neon spheres into a sunlit highland valley with `SkyMesh`, PMREM IBL, shadows, horizon skirt, geological micro-relief, a weathered masonry arch bridge, clean contour survey overlay, and authentic landing screenshots.

**Priority:** P0
**Photorealism Audit:** `threejs-heightfield` (`heightfield.ts`: 2.0/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Both `example/heightfield/vanilla/heightfield.ts` and `example/heightfield/react/heightfield-r3f.tsx` render with physical `SkyMesh`, PMREM IBL, directional cast/receive shadows, aerial haze, and a surrounding terrain skirt (no floating square slab in `#9cb8cc` void)
- [ ] `heightfield-scene.ts` enriches `hills()` with ridged-fBm rock detail, uses TSL slope-driven triplanar PBR terrain (meadow flats, stratified cliff faces, damp hollows, micro-normals/roughness), and replaces bare `BoxGeometry`/`TorusGeometry` with a weathered stone masonry arch bridge + rock outcrop
- [ ] Surface survey visualization defaults to clean terrain-projected elevation contours + translucent slope heatmap + surface-aligned ray-hit reticle (preserving the 9,216 spheres as an optional `markers` toggle so `check:options` passes 100%)
- [ ] `landing/packages/heightfield.mjs` uses genuine captures of the upgraded heightfield demo instead of borrowed `threejs-grass` (`terrain.jpg`) imagery; `prove-heightfield` passes

## Visual Defects / Root Cause
- `example/heightfield/shared/heightfield-scene.ts:11-28` pairs smooth analytical sine hills and bare `BoxGeometry`/`TorusGeometry` with solid `#7d8659` ground, floating `+0.3 m` neon-HSL debug spheres, zero shadows, flat `#9cb8cc` background, and zero environment lighting.
- `landing/packages/heightfield.mjs:18-24` borrows `terrain.jpg` / Grass assets for heightfield cards.

## Implementation
- `example/heightfield/shared/heightfield-scene.ts`: Enrich `hills()` with multi-octave ridged fBm (preserving steep cliff crest at `x = 30`); build weathered masonry stone arch & rock outcrop geometry + triplanar PBR terrain/masonry TSL materials; add projected contour + slope heatmap overlay alongside optional point markers.
- `example/heightfield/vanilla/heightfield.ts` & `react/heightfield-r3f.tsx`: Enable shadows, adopt outdoor sky + PMREM IBL + horizon skirt.
- `landing/packages/heightfield.mjs`: Re-capture authentic heightfield thumbnails & `og/heightfield.jpg`.
