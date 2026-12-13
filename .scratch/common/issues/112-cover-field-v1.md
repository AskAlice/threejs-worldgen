# 112: Cover field v1

**Status:** in-progress
**Blocked by:** [111 — Shared world worker pool](111-shared-world-worker-pool.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Add `coverAt(x, z)`, a pure world query returning cover target, moisture, aspect, stand id and treeline factor. Bake it into 16 m and 32 m lattices in the pool. Demo tree scatter follows the cover, so hills read forested and grassland stays bare, with no hand-placed masks.

## Acceptance

- [ ] `coverAt` is deterministic for a seed and matches the baked lattice within tolerance (node test)
- [ ] Cover responds to biome, slope, aspect, moisture and altitude as the spec describes
- [ ] Demo tree density follows cover; open grassland has no trees
- [ ] Lattice builds run in the pool, not on the main thread
- [ ] Gate 110 passes

## Comments

- **2026-12-13** — Unblocked by 111 (done on main, `05c79aae`). Claimed by a delegated agent (own worktree, pushes to `main`).
