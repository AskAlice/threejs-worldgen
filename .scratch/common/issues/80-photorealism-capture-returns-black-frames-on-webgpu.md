# 80: `scripts/photorealism/capture.mjs` returns black frames for the vehicles scene on WebGPU

**Status:** needs-triage
**Blocked by:** None (can start immediately).

Found by the lander-screenshot work (scatter 28). Capturing the vehicles demo with `scripts/photorealism/capture.mjs`
in its WebGPU mode (one headless Chromium) returned all-black frames. Its WebGL mode captured the same scene correctly,
so the scatter 28 stills were taken on WebGL. The photorealism review loop then grades WebGPU pages from black images,
and the lander media can't show the WebGPU look.

Related but not the same: water 86 (the water demo renders black on WebGPU at 6 km in the live page unless `?clean` is
set). Check whether both share one cause before fixing either.

## Acceptance

- [ ] Repro: `capture.mjs` on the vehicles demo in WebGPU mode, black frame recorded with the command line used
- [ ] Root cause named (capture timing before the first WebGPU present, canvas readback of a WebGPU canvas, or the
      scene itself)
- [ ] WebGPU captures of the vehicles demo and one other demo are non-black and match what the live page shows
- [ ] If the cause is in the capture script, every other caller of the same readback path is fixed too

## Comments

- **2026-12-08** — Coordinator: filed from the W2-B report (scatter 28 comment, line 62).
