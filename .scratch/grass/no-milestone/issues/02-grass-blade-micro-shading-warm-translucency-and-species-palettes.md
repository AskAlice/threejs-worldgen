# 02: Upgrade grass blade micro-shading, warm chlorophyll translucency, dry straw mix & species palettes

**What to build:** Replace smooth plastic single-crease grass blades in `packages/grass/src/material.ts` with soft midrib curvature, longitudinal vein albedo/roughness variation, warm yellow-green chlorophyll translucency + wrap lighting, seeded ~12% dry straw blades, and natural color tuning across `presets.ts`.

**Priority:** P1
**Photorealism Audit:** `threejs-grass` (meadow: 4.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Close-up grass blades (`tall-grass.jpg` angle) show subtle curved midribs (no hard `sign(uv.x - 0.5)` crease), longitudinal vein detail in albedo and roughness, and natural ~10–15% dry/senescent straw blades
- [ ] Backlit blades glow with warm yellow-green chlorophyll translucency (`pow(..., 2.5)` + soft wrap diffuse) rather than flat pale plastic highlights
- [ ] All 8 real-species presets (`kentuckyBluegrass`, `fineFescue`, `stAugustineGrass`, etc. in `packages/grass/src/presets.ts`) read naturally without cyan/teal Astroturf hues or white grazing washout
- [ ] `packages/grass` unit tests and `check:options` pass

## Visual Defects / Root Cause
- `packages/grass/src/material.ts:createGrassMaterial` computes a hard step crease via `sign(uv().x.sub(0.5))` in `bladeNormal`, uses uniform flat blade color/roughness per tuft with narrow cold translucency, and in `packages/grass/src/presets.ts` skews `kentuckyBluegrass` and `fineFescue` cyan/teal while `stAugustineGrass` blows out white at grazing angles.

## Implementation
- `packages/grass/src/material.ts`: Replace `sign(uv.x - 0.5)` with `smoothstep`/clamped linear fold; modulate albedo + `roughnessNode` (`~0.35–0.65`) along `uv.x` veins; multiply `translucency` by warm yellow-green shift (`vec3(1.4, 1.35, 0.45)`) with broader backlit & wrap terms; stochastically mix ~12% dry yellow-tan blades from `seed`.
- `packages/grass/src/presets.ts`: De-teal `kentuckyBluegrass`/`fineFescue` and calibrate `stAugustineGrass` width/roughness.
