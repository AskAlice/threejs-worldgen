# 76: Grilling: settlement network built in tiles — populations and road shape

**Map:** [Forests from ground to orbit](../map.md)

**Type:** grilling (HITL)

**Status:** claimed (coordinator session, 2026-12-08)

**Blocked by:** None (can start immediately). (73 and 74 resolved 2026-12-08.)

## Question

Streaming ([Research: streaming and build budget](74-research-streaming-and-build-budget-for-forests-and-networks.md))
builds the settlement network tile by tile, in H3 regions with a one-ring halo. Populations and links can then no
longer come from a disc-wide rank-size rule and spanning tree. Two decisions for Alice:

1. **Populations.** Settlement size would be set by tier and market-area habitability, with no disc-wide Zipf rank.
   Must the demo hit [common 73](73-grilling-clearings-around-settlements-and-farms.md)'s defaults exactly (1 city
   of ~500k, 2 towns, 20 villages, ~150 hamlets, ~450 farmsteads in the 24 km disc), or within a tolerance? Today
   600k people give no city at all (8 towns, 76 villages, 148 hamlets).
2. **Road shape.** A relative-neighbourhood-graph plan matches 82% of today's road links, so 18% change. Is that
   acceptable? Must any demo keep today's roads?

## Acceptance

- [ ] Population rule written down, with its tolerance against common 73's defaults
- [ ] Road-shape decision written down: what may change and what must stay
- [ ] A one-line gist added to the map's Decisions so far

## Comments

- **2026-12-08** — Graduated from open questions 1–2 of the streaming research (common 74, §6 of
  `research/forest-streaming.md`).
