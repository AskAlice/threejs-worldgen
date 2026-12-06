# 01: Fix degenerate square-hip normals (pitch-black church spire) & enrich church landmark

**What to build:** Eliminate zero-length degenerate normals on square `hip` roofs (`L === W`, `rl = 0`) that turn church spires `#000000` black in `threejs-city`, clamp excessive steep-spire eave overhangs, harden `MeshBuilder.quad` fallback normals, and add architectural openings/finial detail on church landmarks.

**Priority:** P0
**Photorealism Audit:** `threejs-city` (`city.ts`: 3.8/10; `city-street-zoom.png`: 5.5/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Unit test verifies all vertex normals on `buildingGeometry()` for a square `hip` spire (`L === W`, `roofHeight = 12`) have unit length (`|n| > 0.999`) and outward upward component (`ny > 0`)
- [ ] `MeshBuilder.quad()` / `flatNormal()` safely handles any two coinciding vertices without returning `(0, 0, 0)`
- [ ] Steep spires clamp eave overhang drop cleanly and church towers/naves include windows, belfry louvers, and spire finial/cross details
- [ ] Zoomed browser capture of `city.html` shows all four church spire faces lit cleanly by sun/sky/IBL with zero `#000000` black faces; `packages/city` tests pass

## Visual Defects / Root Cause
- **Degenerate spire quads (`city-street-zoom.png`):** `packages/city/src/landmarks.ts:209` creates a square church tower (`L === W`) with `roof: 'hip'`, `roofHeight: tw * c.spire`. In `packages/city/src/building-mesh.ts:311-318`, `rl = Math.max(0, L - W) = 0` emits a 4-vertex quad `[at(-Lo, s*Wo, eave), at(Lo, s*Wo, eave), apex, apex]`. When `face()` reverses winding (`building-mesh.ts:77`), `(apex - apex) × (d - apex)` in `packages/city/src/mesh-builder.ts:112,131-143` produces normal `(0, 0, 0)`, rendering 2 of 4 spire faces completely pitch-black.
- Also `eave = top - o * slope` (`building-mesh.ts:255`) hangs ~1.8 m below tower top on steep spires without a soffit, and `landmarks.ts:204,211` sets `blank: true` on both tower and nave.

## Implementation
- `packages/city/src/building-mesh.ts:310-325`: In `'hip'` roof generation, emit 3-vertex triangles whenever `rl < 1e-4` and clamp spire overhang slope drop cleanly.
- `packages/city/src/mesh-builder.ts:110-143`: Harden `quad()` / `flatNormal()` using Newell's method or fallback edge cross `(c - a) × (d - a)` when `(b - a) × (d - a)` is near-zero.
- `packages/city/src/landmarks.ts:174-222`: Add lancet/arched church window facade style, belfry louver detail, and finial cross on spires.
