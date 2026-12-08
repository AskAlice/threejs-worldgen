# 49: FluidSurface top face at extreme grazing angles (~6°) shows blocky highlights

**What to build:** A flat `FluidSurface` face seen almost edge-on should keep one smooth highlight.

**Context:** Found while fixing #47. With the sim frozen and the camera orbited to 6° elevation, the jelly's top face
is only ~8 depth texels tall (`resolution` 0.65). It still shows white blocks and dark-red dashes the size of a
texel. There are fewer than before #47's blur fix (`/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-bbd67234-3a409e69564eb820/96e9edfb-4367-470a-81c0-dc5be5fc5ad2/scratchpad/shots/w3e-sky-particles/q-before-el6.png` vs `p-after-el6.png`), and 12° and
above are clean.

Suspects:
- the blur's ±b planarity samples land off such a thin strip, so the slope is dropped;
- the composite normal picks the smaller one-sided difference on each axis, and on a curved, thin strip that choice
  flips from texel to texel.

Not yet root-caused.

**Blocked by:** None (can start immediately).

**Status:** needs-triage

- [ ] Frozen jelly at 6° elevation shows no texel-sized blocks or dashes on the top face
- [ ] Silhouettes of drops in front of a pool stay sharp (`mpm-water.html`)

## Comments
