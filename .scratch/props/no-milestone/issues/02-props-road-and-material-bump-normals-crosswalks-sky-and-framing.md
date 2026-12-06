# 02: Add RoadSurface & prop PBR bump normals, junction crosswalks, sky backdrop & closer hero framing

**What to build:** Add TSL screen-space normal bumps (`bump()`) across `RoadSurface` (`packages/props/src/roads.ts`) and `createPropMaterial` (`materials.ts`), fix `bond()` horizontal AA, add junction crosswalks, and upgrade `example/props/vanilla/props.ts` with `threejs-sky`, verge greenery, blended T-junction, and ~2.5× closer camera presets.

**Priority:** P1
**Photorealism Audit:** `threejs-props` (`props.ts`: 3.4/10)
**Blocked by:** #01
**Status:** ready-for-agent

- [ ] `RoadSurface` (`packages/props/src/roads.ts`) evaluates normal relief on cobblestones, asphalt cracks/aggregate, sidewalk joints, gravel, and dirt ruts, plus horizontal `fwidth` filtering in `bond()` (`L176`) and junction crosswalk markings
- [ ] `createPropMaterial` (`packages/props/src/materials.ts`) evaluates `bump()` normals for wood grain, Worley stone mortar, hay straw, concrete pores, brushed metal, and realistic dielectric `'glass'`
- [ ] `example/props/vanilla/props.ts` uses `threejs-sky`, blends the dirt-lane T-junction seam (`L230-240`), scatters roadside grass/trees for context, and positions `spots` camera presets (`street`, `gallery`, `rural`, `pylons`) ~2.5× closer
- [ ] `packages/props` tests, `check:options`, and visual captures pass

## Visual Defects / Root Cause
- Both `packages/props/src/roads.ts` and `materials.ts` rely solely on albedo/roughness modulation without surface `normalNode` perturbation; `roads.ts:176` `bond()` lacks horizontal `fwidth(u).div(w)`.
- `example/props/vanilla/props.ts` sits in a barren flat desert (`spots` at `55–80 m`) with a flat `#9ec4e6` sky and rectangular clipped dirt-road overlap (`:230-240`).

## Implementation
- `packages/props/src/roads.ts` & `materials.ts`: Add screen-space `bump()` normal nodes per road surface and prop material tag, add `fwidth(u)` to `bond()`, add crosswalk/stop-bar options at junctions, and tune `'glass'` parameters (`metalness: 0.05`, low roughness).
- `example/props/vanilla/props.ts`: Wire `Sky`, roadside verge grass/trees, smooth T-junction apron transition, and closer eye-level camera `spots`.
