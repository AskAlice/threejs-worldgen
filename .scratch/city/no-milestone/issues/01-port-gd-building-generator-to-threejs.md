# 01: Port the gradient-descent building generator to three.js

**What to build:** The same building generator in threejs-city: the cell grid, the projected gradient descent (target with setbacks, footprints and height noise, smoothness, support, binarise), the grounding pass, the module routing (ground, garage, entrance, wall, wall alt, feature, attic, corner, cornice, roof, roof corner, landmark, clutter), and generated hip and gable roofs from the distance field. Modules come from the per-asset GLBs (common 39) as instanced meshes. It is fully parametric, seeded and deterministic, plain three.js first with an optional R3F component, and uses InstancedMesh and BufferGeometry. Given the same seed and inputs, it produces the same layout as the Blender node group.

**Files:** `packages/city/src/gd-building*.ts`, `packages/city/test/`

**Blocked by:** common 32 (roof generator fix), common 39 (module GLBs)

**Status:** ready-for-agent

## Acceptance

- [ ] Pure-TS solver: unit tests pin the occupancy field and the module placements for fixed seeds against values exported from Blender
- [ ] Generated roofs (hip, gable, mansard cap) match the Blender output
- [ ] Instanced rendering of the modules; a demo page with the building types
- [ ] Options documented and parametric (repo option conventions)
- [ ] Optional R3F wrapper

## Comments

- 2026-12-06: Split from ticket 28 / 29 (common). The Blender reference is `scripts/blender/gd_building.py`.
