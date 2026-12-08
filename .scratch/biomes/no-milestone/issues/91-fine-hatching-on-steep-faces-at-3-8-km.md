# 91: Steep terrain faces show fine hatching at 3-8 km

**Status:** needs-triage

**Blocked by:** None

Mountain faces on the plane terrain seen from 3-8 km show a fine, regular hatch (thin near-vertical lines a few
pixels apart) that looks like aliasing. Common 05 band-limited every strata, joint and bedding-noise term in
`strataDetail` (`packages/biomes/src/terrain-material.ts`) to its own Nyquist footprint and the hatch stayed, so it
comes from something else: mesh-scale shading (per-vertex curvature or normals), the hill-break bump, or the mid band.

- [ ] Identify the term that draws the hatch (toggle bump, curvature accents and mid band one at a time)
- [ ] Steep faces at 3 and 8 km show no regular hatch, with no loss of resolved relief at 1 km

## Comments

- **2026-12-08** — Found while capturing common 05. Same hatch before and after that change:
  `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-56ba73ef-2d51bb07127840c3/7b3fe1da-e647-4afd-b343-c3f5f0e085bc/scratchpad/shots/cd-side8k.jpg` (top: committed shader, bottom: common 05).
