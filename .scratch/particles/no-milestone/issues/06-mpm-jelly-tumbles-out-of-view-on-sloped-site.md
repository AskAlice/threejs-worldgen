# 06: Keep the MPM Jelly block in view instead of tumbling down the sloped site

**What to build:** On `mpm.html` / `mpm-r3f.html` the jelly block no longer settles where the camera looks: within ~5 s it tumbles about 11 m downhill, piles against the invisible domain wall and leaves the frame. Keep the bounce-and-settle readable from the default camera.

**Priority:** P1
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] With default params the jelly lands, bounces and settles inside the default camera view (centroid stays in frame for ≥ 10 s), on both `mpm.html` and `mpm-r3f.html`
- [ ] The block does not visibly pile up against the domain boundary
- [ ] `?check` parity and `mpm.test.ts` still pass; fps ≥ 30

## Owned Files
- `example/particles/shared/mpm-scene.ts` (`findSite`, `dropAt`)
- `example/particles/vanilla/mpm.ts`
- `example/particles/react/mpm-r3f.tsx`

## Root Cause
- `findSite` (example/particles/shared/mpm-scene.ts:195) accepts 3–8 m of relief over the 28.8 m domain, so the block lands on a ~11° slope. The CPU `MPMReference` reproduces the same run (centroid x 0 → 11.4 m in 5 s, mean speed rising to 4.6 m/s), and friction 2.0 gives an identical trajectory, so it is scene setup, not a solver or GPU parity bug.
- Raising viscosity (5000–20000) slows it but pushes the dt limit past `maxSubsteps` 8.

## Options
- Lower the accepted relief in `findSite` (flatter pad), or pick the flattest candidate.
- Drop lower / closer to a local minimum, or have the camera target follow the jelly centroid.

## Comments
- **2026-12-08** — Found while verifying particles #01 `?check` (HUD mean 4.36 m/s at t 4.7 s, jelly out of frame).
