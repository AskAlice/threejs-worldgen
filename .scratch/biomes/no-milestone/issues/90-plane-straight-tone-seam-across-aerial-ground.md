# 90: A straight tone seam crosses the plane terrain at 1-5 km

**Status:** needs-triage

**Blocked by:** None

On `biomes/vanilla/terrain.html?surface=plane`, aerial views from about 1 to 5 km show a dead-straight line across
open ground where the ground tone steps (lighter on one side). Plane chunks are axis-aligned squares, and the line runs
along a chunk axis for the view's azimuth, so it is probably a chunk or LOD-level boundary where a per-vertex input
(slope, curvature, colour) or a per-chunk uniform differs between the two sides.

- [ ] Find which input steps across the line (vertex attribute vs per-chunk uniform vs shadow cascade edge)
- [ ] No straight tone step on the plane at 1, 3 and 5 km in a before/after capture

## Comments

- **2026-12-08** — Found while capturing common 05. Visible in both the committed shader and the common 05 change
  (same position in both), e.g. `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-56ba73ef-2d51bb07127840c3/7b3fe1da-e647-4afd-b343-c3f5f0e085bc/scratchpad/shots/cd-side3k.jpg` (camera 3 km from
  the plane origin, azimuth 3.74, elevation 0.45: line from the lower centre towards the river bend) and the q1k/q5k
  baselines in `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-56ba73ef-2d51bb07127840c3/7b3fe1da-e647-4afd-b343-c3f5f0e085bc/scratchpad/shots/t2base/plane/`.
