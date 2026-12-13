# 119: Routing in heightfield

**Status:** in-progress
**Blocked by:** None (can start immediately)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Move the flow-routing primitives (fill, flow direction, accumulation, channel extraction) into heightfield. Water re-exports them so nothing downstream changes. This is an expand step: the old exports stay.

## Acceptance

- [ ] The routing primitives live in heightfield, with tests
- [ ] Water imports from heightfield and re-exports the same names
- [ ] No change to water output (existing tests and shots pass)

## Comments

- **2026-12-13** — Claimed by a delegated agent (own worktree, pushes to `main`).
