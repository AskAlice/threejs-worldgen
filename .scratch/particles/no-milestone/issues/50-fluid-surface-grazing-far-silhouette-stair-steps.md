# 50: FluidSurface far silhouette of a grazing top face shows texel stair-steps and glints

**What to build:** The far edge of a flat `FluidSurface` face seen almost edge-on should be a smooth line.

**Context:** Found while fixing #49. With the sim frozen and the camera at 6° elevation, the jelly's top face is now
smooth inside, but its far silhouette row is stair-stepped at depth-texel size (`resolution` 0.65, nearest-sampled),
with a few white glints at the far-left corner (`/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-bbd67234-3a409e69564eb820/96e9edfb-4367-470a-81c0-dc5be5fc5ad2/scratchpad/shots/w3h-fluid/ev49/el1-0-2-6-old-new.png`, last row).

That row has no on-surface texel on its far side, so the blur keeps its raw impostor depth. But a one-sided slope
fallback (+1/+2 texels on the inner side) changed nothing visible (`ev49/onesided-fallback-ab.png`). The likely source is
the composite: the one-sided normal difference at the last texel, or coverage taken from the thickness on a nearest
buffer. Not yet root-caused.

**Blocked by:** None (can start immediately).

**Status:** needs-triage

- [ ] Frozen jelly at 6° elevation: the far silhouette of the top face shows no texel stair-steps or glints
- [ ] `mpm.html` at the default camera is unchanged or better
- [ ] Silhouettes of drops in front of a pool stay sharp (`mpm-water.html`)

## Comments
