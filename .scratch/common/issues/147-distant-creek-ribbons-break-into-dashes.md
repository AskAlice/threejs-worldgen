# 147: Distant creek ribbons break into dashes

**Status:** in-progress
**Blocked by:** None (can start immediately)

Seen from 80–200 m up, creek water a few hundred metres away shows as short dashes with gaps between them, not a
continuous thread. Near creeks are whole. It is already in the 120 shots (`shots/forest-120/run2/*/creek-200m.png`,
top left), so it predates 121.

Likely cause (not yet checked): `sampleAt` skips the creek carve once the terrain's vertex spacing is more than four
times `creeks.maxWidth` (12 m), so coarse terrain tiles keep the uncut ground, while `Rivers` still draws the ribbon at
the creek's surface, below that ground. Where the coarse surface rises above the ribbon, it hides it.

## Acceptance

- [ ] A creek reads as one continuous line (or fades out as a whole) at 80, 200 and 500 m camera height, with no
      dashes, in the scatter sandbox on WebGPU and WebGL
- [ ] Channel banks at 30–150 m height show no sawtooth
- [ ] No near-field change: the carve and ribbons at ground level look the same as now

## Comments

- **2026-12-13** — Found while shooting [121](121-ponds-marshes-washes.md) (`shots/forest-121/run2/vanilla-webgpu/pond-80m.png`,
  bottom right; `marsh-150m.png`, top centre). Possible fixes: stop drawing ribbons past the carve's band limit and
  let a terrain wetness tint carry the line, or lift far ribbons to the coarse ground.
  On WebGL the same view (`run2/vanilla-webgl/pond-80m.png`) shows no distant creek water at all, only the dark
  channel line, so depth precision may also play a part there.
- **2026-12-13** — Same family: at 30–150 m height, channel banks a few hundred metres off show a sawtooth along the
  terrain grid (`shots/forest-121/run3/*/marsh-150m.png` bottom, `wash-30m.png`). This is likely the band-limited
  carve on coarse vertices.
- **2026-12-13** — Triaged by the forest coordinator: ready-for-agent, no blockers. Start by confirming the
  suspected cause (carve skipped on coarse terrain while ribbons keep the creek surface) with a debug view before
  choosing a fix; prefer one place for the band limit shared by carve and ribbons. Not dispatched yet: the GPU lock
  queue is long; it goes out when a capture slot frees.
- **2026-12-13** — Claimed by a delegated agent (own worktree, pushes to `main`).
