# 136: Forest gate exits 1 with no message when its GPU lock wait times out

**Status:** in-progress
**Blocked by:** None (can start immediately)

`scripts/forest-gate.mjs` re-runs itself under `flock -w 900 <gpu.lock>` and exits with flock's status. When other
agents hold the shared GPU lock for more than 15 minutes (common on this machine: forest shot batches wait with
`-w 3600`/`-w 7000`), flock gives up and the gate exits 1 after printing only the npm banner, which reads like a
failed gate. Seen on 2026-12-13 while recording the common 131 baseline.

Workaround: take the lock yourself with a longer wait and hand it over,
`flock -w 7000 ~/.cache/threejs-worldgen-coord/gpu.lock env FOREST_GATE_LOCKED=1 npm run gate:forest -- …`.

## Acceptance

- [ ] A lock timeout prints `forest-gate: GPU lock busy for N s` (or similar) and exits with a distinct status
- [ ] The wait is configurable (`--lock-wait S` or `$GPU_LOCK_WAIT`), and the header documents it

## Comments

- **2026-12-13** — Claimed by the forest coordinator; a delegated agent is on it.
