# 46: Configuration layer, volume grid and detail WFC in threejs-wave-function-collapse

**What to build:** Add the dual-grid pipeline to `packages/wave-function-collapse`: `VolumeGrid`, the 256-entry `ConfigTable` (canonical, rotation, mirror, symmetry), the incremental `ConfigurationLayer`, detail WFC over subtypes that reuses the ticket 42 solver, multi-block stamping, incremental local re-solve, per-instance attributes, colliders, chunking, a worker solve and a volume-editor demo. Use a synthetic configset until 45 lands. Read `.scratch/common/research/wfc-implementation-guide.md` first (sections 1–2 and the section for this ticket). The sources are in `.scratch/common/research/phantom-brigade-wfc/` (`gif-frames/` holds frame strips of the animated images). Guide section 4.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Acceptance

- [ ] ConfigTable tests: 55 canonical classes, the round trip for all 256 bytes, symmetry masks
- [ ] Incremental update: a 1-point edit recomputes ≤8 spots and re-solves locally in under 16 ms
- [ ] Detail WFC deterministic per seed; multi-block matcher tests; colliders via greedy box merge
- [ ] 64×16×64 points solve in under 1 s; worker path plus sync fallback
- [ ] Volume-editor demo page; the README documents the layers
- [ ] Package tests, typecheck and build pass (TS) or the validators pass (Blender); the coordinator's photorealism review before commit

## Comments

- 2026-12-06: Filed from the implementation guide written after reading the Phantom Brigade devlog (Parts 1–3, all images).
