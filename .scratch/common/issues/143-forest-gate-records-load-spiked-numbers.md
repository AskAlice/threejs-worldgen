# 143: Forest gate `--record` keeps numbers measured while the machine load spikes

**Status:** in-progress
**Blocked by:** None (can start immediately)

`scripts/forest-gate.mjs --record` checks the 1-minute load only once, at the start of the run. It warns "a baseline
recorded now is loose" only when the machine is already busy then. When the load rises partway through, the run
writes whatever it measured. On 2026-12-13 (common 127), `--only gallery --record` started at load 20 on 48 cores.
The load climbed to 68 by the last R3F views, which measured 4–11 fps at 98–347 ms of main thread. A clean run
10 minutes later measured 60 fps at 8–13 ms on the same commit. Recorded as is, those views would let a 10× slowdown
pass.

The gallery pages also switch between about 460 and 800 KB of upload per frame from one run to the next, on the same
commit and views. A baseline taken from the low mode then fails the next high-mode run (30 % + 16 KB tolerance).

Possible fix: record each view's load (results.json already has `load`), and have `--record` refuse or flag views
measured at or above the core count. Alternatively, record the worse of two runs for upload and GPU memory. The 127
baseline was merged by hand for now:
- fps comes from the clean run;
- main thread, upload and GPU memory take the worse of the clean run and the record run's unspiked views;
- upload also takes the worse of a third run.

## Acceptance

- [ ] `--record` does not write a view measured while the 1-minute load is at or above the core count (or says so
      per view)
- [ ] Gallery upload noise no longer fails a run on an unchanged commit (a wider tolerance or a two-run record)

## Comments

- **2026-12-13** — Filed from common 127. Run logs are in the coordinator's `shots/forest-127/` (`record-job.log`
  and `results.json` per run).

- **2026-12-13** — Triaged by the forest coordinator: per-view refusal (box 1) plus a two-run record that keeps the
  worse upload and GPU memory per view (box 2), rather than widening the tolerance for everyone. Claimed; a delegated
  agent is on it.
