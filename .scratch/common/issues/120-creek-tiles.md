# 120: Creek tiles

**Status:** in-progress
**Blocked by:** [111 — Shared world worker pool](111-shared-world-worker-pool.md), [112 — Cover field v1](112-cover-field-v1.md), [119 — Routing in heightfield](119-routing-in-heightfield.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Build 1 km creek tiles with a 512 m halo in the pool. Add `creekAt`, carve the channels into terrain, raise riparian cover, draw creek water ribbons and clear plants from the channels.

## Acceptance

- [x] Creeks continue across tile borders without seams (node test on neighbouring tiles)
- [x] `creekAt` returns distance, width, depth and flow
- [ ] Channels are carved into terrain; water ribbons sit in them
- [ ] Riparian cover is higher along creeks; scatter avoids the channel
- [ ] Gate 110 passes

## Comments

- **2026-12-13** — [119](119-routing-in-heightfield.md) is done. `fillDepressions`, `flowReceivers` and
  `flowAccumulation` are exported from `threejs-heightfield` (`packages/heightfield/src/routing.ts`). The outlet mask
  and the running-minimum bed with `maxBreach` (see `research/creeks.md` §6) do not exist yet. Add them to the same
  file, with tests.

- **2026-12-13** — Unblocked by 112 (done on main, `e1342b64`). Claimed by a delegated agent (own worktree, pushes to `main`).

- **2026-12-13** — Slices 1–2 on main.
  - `4f1dda1b` feat(heightfield): `fillDepressions`/`flowReceivers` take an outlet mask; new `monotoneBed` (running
    minimum with `maxBreach`, ponds past deeper rims via `fillDepth`), re-exported from `threejs-water`. Tests in
    `packages/heightfield/test/routing.test.ts` ("outlet cells end the routing…", "monotoneBed cuts through a rim no
    deeper than maxBreach", "…ends a channel before a rim deeper than maxBreach…", "…never rises downstream on a routed
    surface").
  - `5fc9ae70` feat(biomes): `packages/biomes/src/creeks.ts`. 16 m lattice, 1 km tiles, 512 m halo; `creekAt` /
    `world.creekAt`; `CreekTiles` + `biomes.creek` pool job; `sampleAt` carving (band limited by the new `spacing`
    argument), `WorldSample.creek`, chunk climate wetness `max(river, creek)`, `cover.riparian`. `creeks.enabled` is off
    by default, so nothing changes until a page opts in.
  - Tests in `packages/biomes/test/creeks.test.ts` (all pass; heightfield + biomes + water suites 205/205):
    - "creek tiles are the same whichever is built first…": four tiles built in opposite orders in two worlds are
      byte-identical. 3 creeks cross x = 1024 m; at ±1 cm across the edge distance < 5 cm and surface, width and
      depth agree within 1 cm.
    - "…built on the worker pool match tiles built on this thread": 2-worker pool, tiles (0,0) and (1,0).
    - "creekAt gives distance, width, depth, bed, surface, catchment and flow…".
    - "creek water never rises downstream and ends at or above the river or sea…": 575 links in 3×3 tiles, monotone
      within tiles; Water ends never below the water they join; creeks join both rivers and the sea.
    - "creeks cut channels…" and "riparian strips raise cover along creeks; the channel itself is bare".
  - Known limit: each tile routes only its own halo, so a creek whose upstream cut lies beyond the next tile's halo
    can enter that tile up to `maxBreach` higher. A seed-11/seed-3/globe probe over 5×5 tiles found 1–2 such links in
    37–72 tile-edge links (max 1.4 m). A 1024 m halo cut it to 0–1 (max 0.3 m). Values still match exactly on both
    sides of the edge; per-segment water (what `creekAt` and drawing read) still falls.
  - Remaining: water ribbons + `waterAt` creeks (threejs-water), demo opt-in (CreekTiles prefetch in demo-world for
    vanilla + R3F), scatter clearing check, shots, gate 110.
