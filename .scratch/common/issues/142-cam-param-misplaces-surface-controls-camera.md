# 142: `?cam=` and `__DEMO_SHOT__.setCamera` misplace the camera on SurfaceControls pages

**Status:** in-progress
**Blocked by:** None (can start immediately)

Found while shooting [common 137](137-far-flora-impostors-read-fuller-than-their-meshes.md). `installDemoShot`'s
`setCamera(pos, target)` (`example/shared/demo-shot.ts`), which `?cam=x,y,z,tx,ty,tz` also goes through, handles
SurfaceControls (the biomes terrain pages, vanilla and R3F) through its `lookAt` branch:
`ctrl.lookAt(target, |pos - target|)`. Two things go wrong there:

- `SurfaceControls.lookAt` takes a planet-centred focus, but `target` is in render space, which is a floating origin
  at the current focus. Any target away from the current focus sends the camera to the wrong place: on
  `biomes/vanilla/terrain.html?clean`, a target 96 m from the start view put the camera under the sea at night
  (`~/.cache/threejs-worldgen-coord/shots/forest-137/r3/after-h-sagebrush-d19.8-t0.png`).
- `pos` only sets the distance: the view direction stays the controls' current azimuth and elevation.

So `?cam=` shots on terrain pages are not reproducible, and the coordinates `getCamera` reports cannot be fed back.
The common 137 probe worked around it by calling `controls.lookAt(renderPos + controls.origin, d, { elevation })`
directly.

## Acceptance

- [ ] On a SurfaceControls page, `setCamera(pos, target)` and `?cam=` put the camera at `pos` (render space at call
      time) looking at `target`: focus = `target + origin`, distance = `|pos - target|`, and azimuth/elevation from
      `pos - target` in the local frame at the focus
- [ ] `getCamera()` then `setCamera(...)` with its output reproduces the view (unit test with a stub world, or a
      headless shot pair)

## Comments

- **2026-12-13** — Filed from common 137 (forest coordinator's delegated agent).
- **2026-12-13** — Claimed by a delegated agent (own worktree, pushes to `main`).
