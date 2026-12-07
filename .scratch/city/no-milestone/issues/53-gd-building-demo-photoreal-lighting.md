# 53: Photoreal lighting for the gd-building demo

**What to build:** The gd-building demos (vanilla and R3F) render the right layout, but the lighting is flat and washed out next to the Blender reference. Fix it in the demo only:
- an HDRI environment (PMREM) for image-based light and reflections
- a stronger sun-to-sky contrast
- soft shadow edges with no stair-stepping (VSM or PCF soft, sized to the building)
- contact shadows or SSAO where the building meets the ground
- a textured ground (grass or pavement) instead of the flat grey plane

**Files:** `example/city/vanilla/gd-building.ts`, `example/city/react/gd-building-r3f.tsx`

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Acceptance

- [ ] Side-by-side with the Blender renders in common 39, the brownstone, bakery and colonial demos have comparable contrast and depth
- [ ] Shadow edges are soft with no stair-stepping; no acne or peter-panning
- [ ] Headless Chrome screenshots before and after, with zero console errors

## Comments

- 2026-12-06: Filed from the coordinator's review of city 01. The bakery shadow's left edge is stair-stepped and the whole scene looks low-contrast. Screenshots: `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/city01/after/gd-brownstone.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/city01/after/gd-bakery-mansard.png`, `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-blender-gradient-des-d6795df5024beff2/944ea13d-8fbb-4177-9c12-e21a0df4223a/scratchpad/renders/city01/after/gd-colonial-gable.png`.
