# 47: MPM Jelly surface shows banded white streaks on its top face and a soft halo round its silhouette

**What to build:** The settled jelly block on `mpm.html` / `mpm-r3f.html` should read as one glossy gelatin
surface: a smooth sky highlight on the top face and a crisp edge against the grass.

**Context:** Seen while verifying #06 (block now settles in frame at the default camera, so it is easy to see).
In captured frames over ~12 s of sim, the flat top face shows wavy white bands with dark gaps rather than one
continuous highlight, and a translucent blurred fringe a few pixels wide surrounds the silhouette. #06 changed only
the drop site, so this predates it. Likely in the screen-space `FluidSurface` path (`JELLY_SURFACE` in
example/particles/shared/mpm-scene.ts, `packages/particles/src/fluid-surface.ts`): depth-filter normals on a flat
grazing face, and thickness or blur spill past the depth edge. Not yet root-caused.

**Blocked by:** None (can start immediately).

**Status:** needs-triage

- [ ] At the default camera, the settled jelly's top face shows a continuous highlight with no banding
- [ ] No halo or ghost fringe outside the jelly's silhouette against the terrain
- [ ] `?check` parity and particles tests still pass

## Comments
