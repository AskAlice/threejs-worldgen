# 110: Forest perf and shot gate

**Status:** in-progress
**Blocked by:** None (can start immediately)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Make a reference set of forest views (ground, treetop, 500 m, 5 km, 30 km, orbit) on WebGPU and `?webgl`, using the defaults from grilling 93. Add a script that fails when a view drops below its fps floor, goes over the main-thread or upload budget, or logs a GPU/console error. Every later forest ticket must pass it.

## Acceptance

- [ ] Reference views are reproducible from the URL (seed, camera, time of day)
- [ ] The gate reports fps, main-thread ms, upload KB/frame and GPU memory for each view on both backends
- [ ] The gate fails on any console or GPU validation error
- [ ] Baseline numbers and shots for today's main are recorded in the ticket
- [ ] The gate runs headless under the GPU lock and finishes in under 10 minutes

## Comments

- **2026-12-13** — Claimed by a delegated agent (own worktree, pushes to `main`).
