# 120: Creek tiles

**Status:** ready-for-agent
**Blocked by:** [111 — Shared world worker pool](111-shared-world-worker-pool.md), [112 — Cover field v1](112-cover-field-v1.md), [119 — Routing in heightfield](119-routing-in-heightfield.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Build 1 km creek tiles with a 512 m halo in the pool. Add `creekAt`, carve the channels into terrain, raise riparian cover, draw creek water ribbons and clear plants from the channels.

## Acceptance

- [ ] Creeks continue across tile borders without seams (node test on neighbouring tiles)
- [ ] `creekAt` returns distance, width, depth and flow
- [ ] Channels are carved into terrain; water ribbons sit in them
- [ ] Riparian cover is higher along creeks; scatter avoids the channel
- [ ] Gate 110 passes
