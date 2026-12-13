# 120: Creek tiles

**Status:** in-progress
**Blocked by:** [111 — Shared world worker pool](111-shared-world-worker-pool.md), [112 — Cover field v1](112-cover-field-v1.md), [119 — Routing in heightfield](119-routing-in-heightfield.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Build 1 km creek tiles with a 512 m halo in the pool. Add `creekAt`, carve the channels into terrain, raise riparian cover, draw creek water ribbons and clear plants from the channels.

## Acceptance

- [ ] Creeks continue across tile borders without seams (node test on neighbouring tiles)
- [ ] `creekAt` returns distance, width, depth and flow
- [ ] Channels are carved into terrain; water ribbons sit in them
- [ ] Riparian cover is higher along creeks; scatter avoids the channel
- [ ] Gate 110 passes

## Comments

- **2026-12-13** — [119](119-routing-in-heightfield.md) is done. `fillDepressions`, `flowReceivers` and
  `flowAccumulation` are exported from `threejs-heightfield` (`packages/heightfield/src/routing.ts`). The outlet mask
  and the running-minimum bed with `maxBreach` (see `research/creeks.md` §6) do not exist yet. Add them to the same
  file, with tests.

- **2026-12-13** — Unblocked by 112 (done on main, `e1342b64`). Claimed by a delegated agent (own worktree, pushes to `main`).
