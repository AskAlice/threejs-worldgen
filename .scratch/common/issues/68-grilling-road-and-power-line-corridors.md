# 68: Grilling: road and power-line corridors through forest

**Map:** [Forests from ground to orbit](../map.md)

**Type:** grilling (HITL)

**Status:** ready-for-human

**Blocked by:** 67 (Grilling: where forests grow and how dense).

## Question

How do roads and power lines clear corridors through forest? Decide: which networks cut corridors (highway, road, track, rail, powerline, firebreaks?), whether the source is the world-level generateNetworks polylines (packages/city/src/population-network.ts) or per-demo placement, corridor widths and edge treatment (e.g. low scrub regrowth under power lines, verge grass along roads), how the 3D road and pylon/line geometry appears at world scale outside the city demo, and how the corridor mask reaches every vegetation tier including the far field.

## Acceptance

- [ ] Corridor rules written down (networks, widths, edge treatment, data source)
- [ ] Terms settled in `CONTEXT.md`
- [ ] A one-line gist added to the map's Decisions so far

## Comments

- **2026-12-08** — Charted by `/wayfinder` from Alice's forest request (common 63).
