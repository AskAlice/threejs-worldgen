# 150: Gallery's renderer process crashes intermittently in headless Chrome (WebGPU)

**Status:** needs-triage
**Blocked by:** None (can start immediately)

The worldgen gallery (`gallery.html?seed=7`, WebGPU, headless Chrome on the shared NVIDIA machine) sometimes loses its
renderer process: CDP reports `Inspector.targetCrashed`, and the page stops answering `Runtime.evaluate`. A probe then sees
either "page not ready" (the last state it read was still loading) or an evaluate that never returns. It happens on main
without [common 116](116-impostors-to-1-5-km.md): main at `3e7fe30b` crashed on the second visit of a two-visit run.

Runs with common 116's probe (`~/.cache/threejs-worldgen-coord/forest-116-probe.mjs`). A cache run loads the page,
waits for it, then `Page.reload`s it. An fps run loads it once. Shots and JSON are in `shots/forest-116/`.

| tree | mode | runs | crashed or stopped answering |
|---|---|---|---|
| main `97d29c3f` | cache | 1 | 0 |
| main `3e7fe30b` | cache | 3 (one with `?impostors=0`) | 2 (both visit 2, `targetCrashed`; the second ~33 s into the reload) |
| common 116 branch | cache, impostors on | 7 | 3 (all visit 2; one `targetCrashed` ~1 s into the reload, loader at "Baking sky & cloud volume…") |
| common 116 branch | cache, `?impostors=0` | 2 | 1 (visit 1, ~16 s after ready) |
| common 116 branch | fps (one visit) | 7 (vanilla, R3F, WebGL2) | 1 (WebGPU vanilla, V8 OOM ~40 s after load) |

No chrome was in D state and the kernel logged no NVIDIA Xid. earlyoom killed nothing, and ~70 % of RAM was free.
The one crash with Chrome's stderr kept (main `3e7fe30b`, `r3/cache-gallery-main-webgpu-c-chrome.log`) is a **V8
JavaScript out-of-memory** in the renderer: two last-resort Mark-Compact GCs that free nothing (91.5 MB heap, 92.9 MB
committed), then `V8 javascript OOM (CALL_AND_RETRY_LAST)`. The isolate was 32.4 s old, so it was created as the
reload started. The OOM was logged from a renderer thread other than the main thread, so the isolate is most likely a
worker the page starts (the sky's cloud-noise worker in `packages/sky/src/cloud-noise.ts` is one). A 91.5 MB heap is
far below Chrome's usual limit, so either one allocation asks for more than is left or that isolate runs with a small
limit. Earlier crashes had no stderr kept, so they may differ. Chrome's own stderr (`--enable-logging=stderr`) is now
kept per probe run as `<out>-chrome.log`.

## Acceptance

- [ ] The crash reason, from Chrome's log or a crash dump (V8 OOM seen once; still to name the isolate and the
  allocation, e.g. with `--js-flags=--trace-gc` and worker names in the log)
- [ ] Ten two-visit gallery runs in a row with no renderer crash (WebGPU), or the crash filed upstream with a repro

## Comments
- **2026-12-13** — Second V8 OOM with stderr kept, on 116's branch in a one-visit fps run
  (`r4/fps-gallery-webgpu-chrome.log`). It has the same signature: two last-resort Mark-Compacts at 106.3 MB that free
  nothing, then `V8 javascript OOM (CALL_AND_RETRY_LAST)`, logged from a renderer thread other than the main thread.
  The isolate was 39.8 s old, so it started with the page, and the crash came ~40 s after load. Two crashes, at 91.5 MB
  and 106.3 MB, both in an isolate the page starts, point at a worker. Candidates on the gallery are the world/terrain
  pool (`threejs-biomes` `WorldWorkers`), the city worker and the sky's cloud-noise worker. Next step: attach to
  workers over CDP (`Target.setAutoAttach`) and log each worker's URL with `Runtime.getHeapUsage` until the crash.
