# 115: Scatter tile pyramid and slabs

**Status:** in-progress
**Blocked by:** [111 — Shared world worker pool](111-shared-world-worker-pool.md), [112 — Cover field v1](112-cover-field-v1.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Move forest scatter onto world-anchored 64 m / 256 m / 1 km tiles built in the pool. Instances live in persistent per-species GPU slabs with per-tile culling, and heights come from the lattice. Camera movement only streams tiles at the edge.

## Acceptance

- [ ] The same seed gives the same instances regardless of camera path (node test)
- [ ] Moving the camera uploads only new tiles, within the upload budget
- [ ] Per-tile frustum culling; no full-slab re-uploads
- [ ] Instance heights sit on terrain (no floating or buried trunks in shots)
- [ ] Gate 110 passes

## Comments

- **2026-12-13** — Unblocked by 112 (done on main, `e1342b64`). Claimed by a delegated agent (own worktree, pushes to `main`).
