# 111: Shared world worker pool

**Status:** in-progress
**Blocked by:** None (can start immediately)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Add one `WorldWorkers` pool with a generic job protocol (typed request, transferable result, cancel by key, priority by camera distance). Move terrain tile builds onto it with no visual change. This is a prefactor: no other behaviour changes.

## Acceptance

- [ ] One pool is shared by every system on the page; the worker count follows `hardwareConcurrency`
- [ ] Jobs for tiles the camera left are cancelled before they run
- [ ] Terrain builds through the pool; reference shots match the old ones
- [ ] Node tests cover ordering, cancellation and transferable results
- [ ] The main thread spends no more than before on terrain builds (gate 110)

## Comments

- **2026-12-13** — Claimed by a delegated agent (own worktree, pushes to `main`).
