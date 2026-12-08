# 86: Water demo frame is black on WebGPU at 6 km unless `?clean`

**Status:** needs-triage

**Blocked by:** None

`water/vanilla/water.html` on WebGPU, camera at the default coast site pulled back to 7.2 km
(`__DEMO_SHOT__.controls.lookAt(controls.origin.slice(), 7200, { elevation: 1 })`, about 6.1 km up), renders an
all-black canvas (mean luminance 0.4 of 255) while the HUD keeps updating at 60 fps with no console errors. The same
view renders normally with `?webgl` (mean 138) and with `?clean` on WebGPU (mean 139); 2.4 km renders normally without
`?clean`. `?clean` only hides UI chrome with CSS (`example/shared/demo-shot.ts:50`), so the trigger is something the
visible chrome or its readbacks change.

- [ ] Find what differs between the chrome-on and chrome-off WebGPU frame at 6 km and fix it at the root
- [ ] `water.html` without `?clean` renders the 6 km coast view on WebGPU, checked in a headed capture

## Comments

- **2026-12-08** — Found while capturing common 05 (aerial ground detail). Black in 5 of 5 headless WebGPU loads
  this session, with and without the common 05 shader change, so it is not caused by it. An earlier capture the
  same day with the same water and terrain shader code rendered this view, so it may depend on GPU state.
