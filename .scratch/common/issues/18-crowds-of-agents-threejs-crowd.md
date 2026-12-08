# 18: Crowds of agents (threejs-crowd)

**What to build:** The agents are the crowds that have been built, with a traditional bipedal structure.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Behaviour described in the imported issue body is implemented

**Type:** task · imported from GitHub

## Imported issue

- Imported from: [#31](https://github.com/AskAlice/threejs-worldgen/issues/31)
- State: OPEN
- Milestone: threejs-worldgen · M3 — Characters (CHARACTERS.md)
- Labels: enhancement, ready-for-agent, story, project:threejs-worldgen, area:characters
- Packages: shared
- Opened: 2026-10-13

## Request

The agents are the crowds that have been built, with a traditional bipedal structure.

Per CHARACTERS.md: parametric spawning, navigation over terrain and city road graphs, ORCA avoidance, per-agent state machines, LOD (active ragdoll near → animation mid → baked bone-matrix textures far), cap on simultaneous physical ragdolls, grass interactors for the nearest agents. Demo: a crowd running across the world, a projectile knocks agents into writhing active ragdolls who get up.

---
<sub>Migrated from Linear ASK-29 · created 2026-10-09 by Alice Knag · </sub>
<!-- linear-id: ASK-29 -->

## Comments

- **2026-12-08** — Reconciled against working tree: nothing has been implemented. There is no `threejs-crowd` workspace under `packages/`. The only mentions of crowds are doc comments saying the city road graph and snapshot are meant for crowds to consume (`packages/city/src/graph.ts:72`, `packages/city/src/city.ts:295`), and there is no ORCA, agent spawning or crowd demo. Everything still remains. It also depends on 16 and 17, which have not started.
- **2026-12-08** — `threejs-ragdoll` (common 16) gives agents a deterministic `RagdollSim` on any height function (well under 1 ms per 60 Hz step each, one draw call per `Ragdoll`), so a crowd can cap active ragdolls and hand settled ones back to animation. Ragdoll against ragdoll and props is common 77.
