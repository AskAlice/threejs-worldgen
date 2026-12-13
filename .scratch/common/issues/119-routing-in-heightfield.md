# 119: Routing in heightfield

**Status:** ready-for-agent
**Blocked by:** None (can start immediately)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Move the flow-routing primitives (fill, flow direction, accumulation, channel extraction) into heightfield. Water re-exports them so nothing downstream changes. This is an expand step: the old exports stay.

## Acceptance

- [ ] The routing primitives live in heightfield, with tests
- [ ] Water imports from heightfield and re-exports the same names
- [ ] No change to water output (existing tests and shots pass)
