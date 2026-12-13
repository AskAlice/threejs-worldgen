# 128: Forests from orbit

**Status:** ready-for-agent
**Blocked by:** [113 — Canopy shading at distance (T4)](113-canopy-shading-at-distance.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Bake cover into the planet maps (T5). Canopy shading hands off to the planet maps between 10 and 30 km altitude, seamless across cube faces. Follows the defaults in grilling 91 until it is decided.

## Acceptance

- [ ] Forests are visible from orbit and match the ground cover
- [ ] No pop or colour jump during a 10→30 km climb (recording)
- [ ] No seams across cube faces
- [ ] The bake runs in workers
