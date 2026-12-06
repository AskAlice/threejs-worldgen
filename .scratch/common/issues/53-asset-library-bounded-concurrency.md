# 53: Bounded GLB load concurrency and material dedupe in loadAssetLibrary()

**Status:** in-progress
**Area:** app / three.js assets
**Found:** 2026-12-06, coordinator review of ticket 50

## Problem

Ticket 50 hit `ERR_INSUFFICIENT_RESOURCES` and ~1,800 redundant WebP decodes when loading 87 GLBs at once in the volume editor, and fixed it inside `packages/wave-function-collapse/src/volume/rendering.ts` (bounded GLTFLoader concurrency, in-flight `THREE.Cache`, shared named-material dedupe). The main app's `src/three/assets.ts` `loadAssetLibrary()` loads every asset GLB in parallel with no such limit, so it will hit the same failure as the asset count grows (ticket 39 per-asset export).

## Acceptance

- [ ] `loadAssetLibrary()` caps concurrent GLB fetch/parse (reuse the ticket 50 approach; no new dependency)
- [ ] Materials with the same name and texture set are shared across loaded assets
- [ ] No console/network errors loading the full library in one short-lived headless Chrome run; screenshot path in a comment

## Notes

Optional coordinator-only follow-up: a dev middleware in `example/vite.config.ts` serving `scripts/blender/assets/cfg` at `/assets/cfg` would let the volume editor drop its `/@fs/` fallback.

## Comments
