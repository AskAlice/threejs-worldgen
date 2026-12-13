# 122: Settlement network in tiles

**Status:** in-progress
**Blocked by:** [111 — Shared world worker pool](111-shared-world-worker-pool.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Build the settlement network in tiles from H3 regions, in the pool. Add `corridorAt` for highways, roads, tracks, rail and power lines. Draw roads, rail and pylons in every demo built on `createDemoWorld`.

## Acceptance

- [ ] The network is deterministic per seed and continuous across regions (node test)
- [ ] `corridorAt` returns kind, distance and width (highway 40 m, road 20 m, track 6 m, rail 25 m, power line 40 m)
- [ ] Roads, rail and pylons are drawn in createDemoWorld pages
- [ ] Builds run in the pool; gate 110 passes

## Comments

- **2026-12-13** — Unblocked by 111 (done on main, `05c79aae`). Claimed by a delegated agent (own worktree, pushes to `main`).
