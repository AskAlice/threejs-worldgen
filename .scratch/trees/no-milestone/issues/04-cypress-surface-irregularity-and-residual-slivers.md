# 04: Cypress surface irregularity and residual leaf slivers

**What to build:** Polish left over from the trees 03 review:
- **Cypress:** the column outline is now continuous, but the surface is evenly scalloped, which reads as clipped topiary. Real Italian cypress has irregular vertical flame-like foliage masses, deep dark recesses, a few protruding sprays, and lighter yellow-green tips on the sunlit side. Break the even scallop pattern with seeded variation in mass size and depth.
- **Oak close-up:** a few long, streaky edge-on slivers remain at the crown edge (top right of the close-up from below). Find which cards stay near edge-on and cup or re-orient them.

**GLB constraint:** only changes a glTF/GLB export keeps.

**Files:** `packages/trees/**`

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Acceptance

- [ ] The cypress at 20 m and at 5 m shows irregular flame-like masses, with no regular scallop grid
- [ ] The oak close-up from below shows no streaky slivers
- [ ] `render_assets.py --only tree` before/after renders and a GLB round trip; each tree GLB is at most 2 MB; package tests pass

## Comments

- 2026-12-07: Filed from the coordinator's review of trees 03. Images: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/trees03/after/_sheet_after.png` and `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/trees03/after/closeup-oak-leaves.png`.
