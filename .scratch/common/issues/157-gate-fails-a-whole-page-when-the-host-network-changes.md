# 157: Gate 110 fails a whole page when the host's network changes during its load

**Status:** in-progress
**Blocked by:** None (can start immediately)

`scripts/forest-gate.mjs` loads each page once per backend. If the page is not ready within 150 s, every view of
that page and backend fails (`page not ready in 150 s`). Chrome aborts a load in flight with
`net::ERR_NETWORK_CHANGED` when the host's network interfaces change, even though Vite is on the same host. On the
shared machine, Docker containers start and stop often, and their `veth` interfaces come and go with them (likely
cause; not traced).

Seen on 2026-12-14 in the forest-128 gate (`shots/forest-128/gate-full4` in the coordinator's cache): 34/40 views.
All 6 failures were `scatter-r3f` on WebGPU, `page not ready in 150 s`, and the only console line was
`network: Failed to load resource: net::ERR_NETWORK_CHANGED`. The same page passed on WebGL in the same run, and
its WebGPU views passed 6/6 when re-run alone (`gate-full4-r3f`).

## Acceptance

- [ ] A page load that fails with `net::ERR_NETWORK_CHANGED` is retried once (fresh navigation), and if it still
      fails the gate exits 75 (retry later), not 1
- [ ] A page that is not ready for any other reason still fails the gate (exit 1)

## Comments
- **2026-12-14** — Triaged and claimed by the forest coordinator; a delegated agent is on it.

