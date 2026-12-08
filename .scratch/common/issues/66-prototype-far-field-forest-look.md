# 66: Prototype: far-field forest look (stand impostors + canopy shading)

**Map:** [Forests from ground to orbit](../map.md)

**Type:** prototype (HITL)

**Status:** ready-for-human

**Blocked by:** None (can start immediately). (64 and 65 resolved 2026-12-08.)

## Question

Which far-field forest representation does Alice accept? Build a cheap rough prototype of the tier chain 64 recommends — at minimum the tiers beyond today's 360 m cutoff — on the gallery overview and one planet altitude, and put it in front of Alice next to the 65 baseline shots. Decide the look, the switch distances and the quality knob.

## Acceptance

- [ ] Prototype branch or demo flag linked here, with screenshots side by side with the baseline
- [ ] Alice's decision recorded (accepted tiers, distances, what changes) and the fps measured on both backends
- [ ] Measured in the browser, for the streaming research's open questions 3–5: the WebGPU compute cull and indirect
  draws at ~400k instances, and draw-submission main-thread time per backend; T2 trees on 16 m lattice heights on
  cliffs (do they float or sink?); T4 cover as a chunk vertex attribute against a camera-centred cover texture
  (chunk rebuild churn)

## Comments

- **2026-12-08** — Charted by `/wayfinder` from Alice's forest request (common 63).
- **2026-12-08** — Took open questions 3–5 from the streaming research (common 74, §6 of `research/forest-streaming.md`).
