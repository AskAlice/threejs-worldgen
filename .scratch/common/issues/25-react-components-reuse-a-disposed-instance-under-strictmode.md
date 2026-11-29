# 25: React components reuse a disposed instance under StrictMode

**What to build:** Several React components build their instance in `useMemo` and dispose it in a separate effect
cleanup. React StrictMode (development) runs effects, their cleanup, then the effects again, so the instance is disposed
and then reused. Move each to the pattern `<Scatter>`, `<Sky>` and (since PR #93) `<Props>` / `<RoadPath>` use: create
and dispose inside one effect, held in state.

**Blocked by:** None (can start immediately).

**Status:** needs-triage

**Type:** bug

Components with the pattern (`useMemo(() => new …)` plus `useEffect(() => () => x.dispose(), [x])`):

- [ ] `packages/vehicles/src/react.tsx`: `<Fleet>`, `<Traffic>`, `<Vehicle>`, `<Exhaust>`
- [ ] `packages/sky/src/react.tsx`: stars and meteors
- [ ] `packages/weathering/src/react.tsx`: the component at line 200 and `<Lightning>`
- [ ] `packages/particles/src/react.tsx`: `<ParticleGrid>`
- [ ] Each R3F demo of those packages renders with `?strict` and no console errors

## Comments

- **2026-11-29** — Found while fixing the same bug in `threejs-props` (ticket 24). Only props was confirmed broken
  (its `dispose()` clears the meshes and `reset()` skips the unchanged layout); the others are listed from the code
  pattern and not yet reproduced, so whether each one visibly breaks depends on what its `dispose()` tears down.
  `example/shared/r3f-shared.tsx` now accepts `?strict` to check.
