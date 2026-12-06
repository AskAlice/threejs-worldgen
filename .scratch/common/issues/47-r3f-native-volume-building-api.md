# 47: React Three Fiber-native volume building API

**What to build:** An R3F API that feels native: declarative `<Volume>`/`<Fill>`/`<Carve>`/`<Footprint>`, a Suspense-loaded `<ConfigSet>`, the one-line `<Building lot style floors seed>`, hooks (`useVolume`, `useWFC`, `useBuildingColliders`), instance pointer events mapped to spots and points (an editor in a few lines), worker solves with startTransition, optional collapse animation, and StrictMode-safe disposal. Read `.scratch/common/research/wfc-implementation-guide.md` first (sections 1–2 and the section for this ticket). The sources are in `.scratch/common/research/phantom-brigade-wfc/` (`gif-frames/` holds frame strips of the animated images). Guide section 5.

**Blocked by:** 46 (landed 2026-12-06)

**Status:** ready-for-agent

## Acceptance

- [ ] Components and hooks as listed in guide section 5, with tests (React test renderer or the R3F test utils) and StrictMode dispose tests
- [ ] Pointer events: instanceId mapped to spot and point; hover highlight via instance attribute
- [ ] Demo: an R3F editor in about 30 lines of JSX; screenshots via one short-lived headless Chrome
- [ ] Optional rapier colliders behind an optional peer dependency
- [ ] Package tests, typecheck and build pass (TS) or the validators pass (Blender); the coordinator's photorealism review before commit

## Comments

- 2026-12-06: Filed from the implementation guide written after reading the Phantom Brigade devlog (Parts 1–3, all images).
