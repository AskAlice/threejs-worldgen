# 48: MPM Jelly side faces show a streaky translucent rim inside the silhouette

**What to build:** The jelly's side faces in `mpm.html` / `mpm-r3f.html` should run smoothly into their silhouette.
Right now there is a ~20 px translucent rim of darkened grass, stacked with horizontal streaks.

**Context:** Found while fixing #47. That fix put the silhouette on the particle hull, but a rim remains *inside* the
hull, where the corner chords are short. The faint tint there is expected from Beer–Lambert absorption. The streaks
are not: each particle row draws its own line.

They persist with `refraction: 0`, with `absorption: [0,0,0], turbidity: 0`, and with `smoothing: 5`
(`/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-bbd67234-3a409e69564eb820/96e9edfb-4367-470a-81c0-dc5be5fc5ad2/scratchpad/shots/w3e-sky-particles/u-*.png`), so the likely source is per-row bumps in the composite normals or in the unsmoothed thickness
(`thickRT`). The `soaked` 0.6 darkening of whatever lies behind the surface also darkens this rim, even though
the gel there is not touching the ground. Not yet root-caused.

**Blocked by:** None (can start immediately).

**Status:** needs-triage

- [ ] At the default camera, the side faces show no horizontal streaks in the rim near the silhouette
- [ ] Water demos (`mpm-water.html`) are unchanged or better

## Comments
