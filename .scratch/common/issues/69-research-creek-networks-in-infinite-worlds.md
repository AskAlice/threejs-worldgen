# 69: Research: creek networks in infinite and planet worlds

**Map:** [Forests from ground to orbit](../map.md)

**Type:** research (AFK)

**Status:** ready-for-agent

**Blocked by:** None (can start immediately).

## Question

How can creeks (small streams below today's river size class) be generated deterministically in infinite and planet worlds, where today rivers are a single noise field (packages/biomes/src/world.ts:79-95) and flow-accumulated hydrology (packages/water/src/hydrology.ts) only runs on bounded maps? Survey stream-order (Strahler) approaches, noise/graph/erosion-based creek generators, local tile-wise flow routing, terrain carving at creek scale, and riparian vegetation patterns; list the options with cost and fit.

## Acceptance

- [ ] Summary in `.scratch/common/research/creeks.md` with sources and 2–4 candidate approaches compared
- [ ] A recommended approach and what it needs from biomes, water and scatter

## Comments

- **2026-12-08** — Charted by `/wayfinder` from Alice's forest request (common 63).
