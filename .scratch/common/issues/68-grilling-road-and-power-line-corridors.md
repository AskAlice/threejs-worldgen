# 68: Grilling: road and power-line corridors through forest

**Map:** [Forests from ground to orbit](../map.md)

**Type:** grilling (HITL)

**Status:** claimed (coordinator session with Alice, 2026-12-08)

**Blocked by:** None (67, Grilling: where forests grow and how dense, resolved 2026-12-08).

## Question

How do roads and power lines clear corridors through forest? Decide: which networks cut corridors (highway, road, track, rail, powerline, firebreaks?), whether the source is the world-level generateNetworks polylines (packages/city/src/population-network.ts) or per-demo placement, corridor widths and edge treatment (e.g. low scrub regrowth under power lines, verge grass along roads), how the 3D road and pylon/line geometry appears at world scale outside the city demo, how the corridor mask reaches every vegetation tier including the far field, and how roads cross creeks (culverts, fords or bridges; creeks from common 69).

## Acceptance

- [ ] Corridor rules written down (networks, widths, edge treatment, data source)
- [ ] Terms settled in `CONTEXT.md`
- [ ] A one-line gist added to the map's Decisions so far

## Comments

- **2026-12-08** — Charted by `/wayfinder` from Alice's forest request (common 63).
- **2026-12-08** — Creek crossings added to the question (open question 5 of the creek research, common 69).
