# 84: Screen-space reflection draws dark rims round the reflected boat hull at grazing range

**What to build:** At eye level next to the moored boat, the water's screen-space reflection must show the hull as a reflection (dark-red patches broken by the ripples), not as pale sky-coloured blobs each outlined by a 1–3 px dark rim.

**Context:** Found while closing common #22. Flat demo `water/vanilla/water.html?surface=plane`, camera moved 16 m from the orbit target and lowered to 2.6 m above the sea (HUD `altitude 2.6 m`), boat in the upper right. Experiments, all at the same frozen wave time:

- prepass off (`ocean.setPrepass(null)`): rims gone (no SSR).
- boat hidden: rims round the large blobs gone; a few dotted rims remain round small blobs on the left.
- sail hidden: rims stay, so the hull/cabin cause them.
- validating the final hit against the full-resolution depth (`sceneViewZ(hitUv)`) instead of the half-resolution prepass depth: no change.
- rim colour is a flat dark neutral (~#30302a after tone mapping), with `zDiff` ≈ 0.1 m and the hit ~7 m from the camera, i.e. accepted hits on the near hull.

So hits are accepted only in a thin band along the reflected silhouette while rays into the hull body fall back to the sky. Suspects: the `above` gate (`smoothstep(0.15, 0.55, above)`) or the thickness test rejecting the hull's interior, or the 32-step quadratic march overshooting the near hull so only grazing rays bracket it. Adding a texture read to the water material hits the 16 sampled-texture limit on WebGPU, so a fix must not add one.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] At 2.6 m beside the boat (`?surface=plane`), the hull's reflection reads as a broken dark-red reflection with no dark outlines round pale blobs
- [ ] The far-bank tree reflections at the default flat view are unchanged
- [ ] No new sampled texture in the water material (stays within 16 per fragment stage)
- [ ] Water tests and typecheck pass

## Comments
