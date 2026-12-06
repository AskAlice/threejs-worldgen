# 02: Refine exotic tree crown silhouettes & add flared branch-collar trunk junctions

**What to build:** Re-tune artificial crown envelopes and branching profiles (`jungleEmergent`, `baobab`, `pine`, `redwood`) in `packages/trees/src/species.ts` and `space-colonization.ts`, and flare trunk-to-limb branch collars smoothly in `tree.ts`.

**Priority:** P2
**Photorealism Audit:** `threejs-trees` (`scatter.html?lineup`: 5.2/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `jungleEmergent`, `baobab`, `pine`, and `redwood` presets display organic multi-tiered or irregular silhouettes instead of golf-tee, bowling-pin, lollipop, or bottle-brush primitives
- [ ] Child branches flare cleanly at trunk junctions with reduced abrupt cylinder seams
- [ ] Full 29-species lineup (`scatter.html?lineup`) renders cleanly; `packages/trees` unit tests & options coverage pass

## Visual Defects / Root Cause
- Several preset species (`jungleEmergent`, `baobab`, `pine`, `redwood`) use overly symmetric crown attractors and rigid branch thickness tapering in `packages/trees/src/species.ts`, `space-colonization.ts`, and `tree.ts`.

## Implementation
- `packages/trees/src/species.ts` & `space-colonization.ts`: Tune crown envelope asymmetry, sub-canopy tiers, and outer twig taper ratios for the affected presets.
- `packages/trees/src/tree.ts`: Add flared branch-collar vertex weighting where child branch tubes meet parent stems.
