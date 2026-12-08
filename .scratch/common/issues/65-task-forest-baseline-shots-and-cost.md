# 65: Task: forest baseline — reference shots, fps and per-tier cost

**Map:** [Forests from ground to orbit](../map.md)

**Type:** task (AFK)

**Status:** ready-for-agent

**Blocked by:** None (can start immediately).

## Question

What does the forest situation measure today? Capture the reference views every later ticket will compare against: gallery overview, world.html, three createDemoWorld demos (e.g. city, vehicles, fauna), and planet views at 1 km, 10 km, 100 km and orbit — each with fps (WebGPU and ?webgl), visible tree instances, triangles and draw calls, with impostors off and on. Also measure the marginal cost of trees per tier (mesh, simplified, impostor) so the budget split can be decided.

## Acceptance

- [ ] Shot sheet with every reference view and its numbers in `.scratch/common/research/forest-baseline.md` (screenshots in a temp dir, linked from the ticket, not committed)
- [ ] Per-tier cost table (fps delta per 10k instances, per backend)
- [ ] The headless capture recipe written down so later tickets reproduce the exact views

## Comments

- **2026-12-08** — Charted by `/wayfinder` from Alice's forest request (common 63).
