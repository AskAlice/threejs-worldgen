# 150: Gallery's renderer process crashes intermittently in headless Chrome

**Status:** needs-triage
**Blocked by:** None (can start immediately)

The worldgen gallery (`gallery.html?seed=7`, headless Chrome on the shared NVIDIA machine; mostly WebGPU, once WebGL2)
sometimes loses its
renderer process: CDP reports `Inspector.targetCrashed`, and the page stops answering `Runtime.evaluate`. A probe then sees
either "page not ready" (the last state it read was still loading) or an evaluate that never returns. It happens on main
without [common 116](116-impostors-to-1-5-km.md): main at `3e7fe30b` crashed on the second visit of a two-visit run.

Runs with common 116's probe (`~/.cache/threejs-worldgen-coord/forest-116-probe.mjs`). A cache run loads the page,
waits for it, then `Page.reload`s it. An fps run loads it once. Shots and JSON are in `shots/forest-116/`.

| tree | mode | runs | crashed or stopped answering |
|---|---|---|---|
| main `97d29c3f` | cache | 1 | 0 |
| main `3e7fe30b` | cache | 3 (one with `?impostors=0`) | 2 (both visit 2, `targetCrashed`; the second ~33 s into the reload) |
| common 116 branch | cache, impostors on | 8 | 4 (three on visit 2, one `targetCrashed` ~1 s into the reload, loader at "Baking sky & cloud volume…"; one on visit 1, ~33 s after load) |
| common 116 branch | cache, `?impostors=0` | 2 | 1 (visit 1, ~16 s after ready) |
| common 116 branch | fps (one visit) | 7 (vanilla, R3F, WebGL2) | 1 (WebGPU vanilla, V8 OOM ~40 s after load) |
| common 116 branch | gate 110 (one load, four views) | 6 gallery loads (vanilla and R3F, both backends) | 3 (WebGL2 vanilla at the third view; on 2026-12-14 WebGPU vanilla before ready and WebGL2 vanilla at the second view) |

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
- **2026-12-14** — Two more crashes on 116's branch. (1) A cache run's first visit (`r7/cache-gallery-webgpu-chrome.log`,
  ~33 s after load): **two isolates ran out of memory in the same 30 ms**, on two different renderer threads, neither
  the main one. Each logged two last-resort Mark-Compacts that free nothing (115.3 MB and 65.9 MB heaps), then
  `V8 javascript OOM (CALL_AND_RETRY_LAST)`. Two workers failing together at modest, different heap sizes looks like
  the renderer process running out of memory it can reserve (a process-wide cap, address space or committed memory)
  rather than one worker leaking; the per-worker heap logging suggested above would still name them. (2) Gate 110
  (`gate-r6`): the WebGL2 gallery reported "page crashed" on its third view (1 km) and stopped answering on the
  fourth, so the crash is not WebGPU-only. That run kept no Chrome stderr.
- **2026-12-14** — Two more in gate 110 run r11 on 116's branch (load 23–45). `gallery` on WebGPU was not ready within
  150 s, and then the page crashed. `gallery` on WebGL2 measured the overview (59.3 fps) and crashed on the second view
  (`hills`: `CDP timeout: Runtime.evaluate`, then "page crashed"). The gate keeps no Chrome stderr, so the reason for
  these two is unknown. Box 1 needs a probe run with stderr kept (the probe keeps it), not the gate.
- **2026-12-14** — A second V8 OOM signature, from the two gallery crashes in probe run r10 (116's branch at
  `b291dba5`, Chrome stderr kept as `r10/cache-gallery-webgpu-chrome.log` and `r10/prof-gallery-overview-webgpu-chrome.log`).
  One isolate's heap was large and growing fast: 376.8 → 390.7 MB in 30 ms at 75 s in one run, and 512.8 → 517.5 MB at
  27.8 s in the other, each logged as "Scavenge (during sweeping)". Then 8 and 13 threads of that process logged
  `V8 javascript OOM (MarkCompactCollector: young object promotion failed)` at once. The earlier signature (r7, r9) was
  `CALL_AND_RETRY_LAST` after last-resort Mark-Compacts at 66–115 MB. So there are two failure modes: a small isolate
  at its limit, and a large one allocating about 0.5 MB/ms when it fails. The log does not name either isolate.
- **2026-12-14** — Main's common 154 (`154-gallery-renderer-hangs-or-crashes-after-framing-the-overview.md`, filed
  08:39 by another agent, in progress) tracks the same gallery hangs and crashes. It dates them to main at `a0a30645`
  and later, and is bisecting six code commits. 116's branch was rebased onto `9331a8ba` (after `a0a30645`) at 05:49.
  Its gallery loads in gate 110 went from 0 of 4 crashed (r9, before that rebase) to 3 of 4 (r10) and 4 of 4 (r11, load
  23–45). That fits 154's range, so the gate crashes since r10 are most likely 154's, not 116's. Check this ticket
  against 154 once it has a cause.
- **2026-12-14** — r11 two-visit gallery run on WebGL2 (116's branch on `9331a8ba`, load 24–29;
  `r11/cache-gallery-webgl-chrome.log`). An isolate run by a thread other than the renderer's main thread (tid ≠ pid,
  so most likely a worker) did two last-resort Mark-Compacts at 25.6 s that freed nothing (432.8 MB heap). Then it
  logged `V8 javascript OOM (CALL_AND_RETRY_LAST)`. The page stopped answering CDP. So a worker can hold over 400 MB,
  which points at a worker whose heap grows (a cache or a queue) more than at one big allocation.
- **2026-12-14** — The r11 two-visit run on WebGPU crashed as well (`r11/cache-gallery-webgpu-chrome.log`, not ready
  in time). The isolate that failed was 221 ms old with a 3.4 MB heap. Its last-resort Mark-Compacts freed nothing,
  then `V8 javascript OOM (CALL_AND_RETRY_LAST)`. A new isolate that cannot get past 3.4 MB is not at its own limit. So
  the memory running out is the whole process's (the pointer-compression cage that Chrome's isolates share is 4 GB).
  Across the crashes, the failing isolates held 3.4, 66, 86, 115, 390, 433 and 517 MB. That spread fits one shared
  budget used up by the page's isolates together (main thread plus workers), not one isolate's limit. A heap snapshot
  of the main thread and of each worker ~20 s after load would show which one holds it. For main's common 154.
- **2026-12-14** — Main itself crashes too, so 116's branch is ruled out. Gallery `?seed=7` on WebGPU, served from a
  clean checkout of origin/main at `9331a8ba` (the main that 116 was rebased on), three fps probes 11:14–11:23, load
  26–107: all three crashed. Run 1's renderer ended `V8 javascript OOM (CALL_AND_RETRY_LAST)` after last-resort
  Mark-Compacts at 424.5 MB that freed nothing. Runs 2 and 3 timed out on CDP the same way
  (`~/.cache/threejs-worldgen-coord/shots/forest-116/r12/fps-main-gallery-webgpu-*`). Same signature as on the
  branch. For main's common 154.
