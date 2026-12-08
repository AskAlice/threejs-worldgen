# 71: Scene `onBeforeRender` hook chains drop or resurrect siblings when disposed out of order

**Status:** ready-for-agent
**Blocked by:** None (can start immediately).

Several packages auto-update by wrapping `scene.onBeforeRender`. They capture the previous callback and restore it
unconditionally on dispose (`this.unhook = () => { scene.onBeforeRender = previous }`). Unless objects are disposed in
exact reverse creation order, this breaks the chain:

- Create A, then B on one scene, and dispose A first. The scene gets A's `previous` back, which silently drops B's hook,
  so B stops streaming.
- Then dispose B. The scene gets B's `previous` back, which is A's hook: the disposed A runs `update()` every frame.

Before scatter #75 was fixed, the second case threw `TypeError … at Scatter.ensurePool` every frame. A disposed scatter is
now inert, so the dropped-sibling half still matters. The test 'a disposed scatter stays inert…'
(packages/scatter/test/scatter.test.ts) exercises the FIFO order.

Grass already solved this with one listener set per scene: `subscribeScene` in packages/grass/src/grass-scene.ts, which
restores the original callback only when the last listener leaves. Still on the old pattern:

- packages/scatter/src/scatter.ts (constructor)
- packages/biomes/src/terrain.ts:213
- packages/city/src/city.ts:246, packages/city/src/settlements.ts:69
- packages/props/src/props.ts:345
- packages/water/src/common.ts:80
- packages/fauna/src/common.ts:127

- [ ] Every scene auto-update hook survives any dispose order. Disposing one object never stops or resurrects another
      object's per-frame update.
- [ ] Each package either reuses a subscribe-per-scene helper like grass's `subscribeScene`, or uses a shared one.
      Packages are published separately, so choose deliberately between a tiny copy per package and a shared helper
      dependency.
- [ ] A regression test per package (or one for the shared helper): two subscribers on one scene, disposed FIFO; the
      survivor keeps updating and the disposed one never runs.

## Comments

- **2026-12-08** — Found while fixing scatter #75 (the dispose-then-update TypeError). Only scatter's own crash was fixed
  there; the hook-chain ordering is left for this ticket because it spans seven packages.
