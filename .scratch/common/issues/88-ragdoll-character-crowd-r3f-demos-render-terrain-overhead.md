# 88: Ragdoll, character and crowd R3F demos draw the planet terrain overhead and black ground

**Status:** needs-triage

**Blocked by:** None (can start immediately).

Found while capturing landing images for common 78, 82 and 85. On WebGPU, the React Three Fiber demos
`ragdoll/react/ragdoll-r3f.html`, `character/react/character-r3f.html` and `crowd/react/crowd-r3f.html` show the
globe's terrain as a dome *above* the camera, with sky between it and the horizon. Everything below the horizon is
near-black. The figures, balls, crates and agents still render and are lit. The vanilla pages render the same scene
correctly.

All three call `createGlobeWorld({ seed: 11 })` and mount with `far: 350_000`. `fauna-r3f` and `city-r3f` use the
same far plane and the same globe helper and render correctly, so depth range is unlikely to be the cause. The
camera (or the local ground the bodies stand on) probably sits below the globe surface, or the scene's up axis is
flipped in these three pages. Seen in headless Chrome (`scripts/photorealism/capture.mjs`, `?clean`, 1280×720).
It has not yet been checked in a headed browser or on WebGL.

The landers for these packages use vanilla-page images only, so they are not affected.

- [ ] Reproduce in a headed browser on WebGPU and WebGL; note which backends are affected
- [ ] Find what these three pages do differently from `fauna-r3f` (camera start, ground height, globe frame)
- [ ] Fix it so each R3F page matches its vanilla page from the same seed and camera; screenshot all three

## Comments

- **2026-12-08** — Filed from common 78/82/85. Contact sheet of the three R3F pages next to `fauna-r3f` was kept in
  the capture scratch directory (not committed).
