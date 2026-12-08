# 03: `Grass.update()` after `dispose()` throws "tiles were updated before the material was created"

**Status:** ready-for-agent
**Blocked by:** None (can start immediately).

`Grass.dispose()` (packages/grass/src/grass.ts `dispose`) clears the tile stream and nulls `this.material`, but keeps the
settings. The next `update()` streams tiles in again, and `TileGeometryStore.create` (packages/grass/src/grass-geometry.ts:74)
throws `Error: Grass: tiles were updated before the material was created.`

The scatter demo hits it on every reload. It disposes grass in `beforeunload` (example/scatter/vanilla/scatter.ts), and
its animation loop keeps calling `grass?.update()` until the navigation commits. Headless repro: load
`scatter.html?webgl`, dispatch `beforeunload`, run 10 frames. Result: 27 errors at `TileStream.createTile`
(grass-tiles.ts:360). The same thing can happen from a scene hook another object resurrects, or from R3F `useFrame`
between cleanup and re-render. Until scatter #75 was fixed, `scatter.update()` threw first in that loop and hid this error.

Same root cause as scatter #75: dispose leaves the object half-torn-down instead of inert. Scatter's fix: `dispose()`
drops the layers via `reset()`, so a late `update()` has nothing to build.

- [ ] A disposed `Grass` (and `Corn`, if it shares the path) makes `update()` a no-op instead of rebuilding tiles
- [ ] Regression test in `packages/grass/test`: create, update, dispose, update → no throw, no new tiles or meshes
- [ ] Browser check: `scatter.html` `beforeunload` teardown followed by frames logs no grass errors

## Related

- scatter no-milestone #75 (same bug class, fixed in `Scatter.dispose`)
- common #63 (scene `onBeforeRender` hook chains resurrect disposed hooks)

## Comments

- **2026-12-08** — Found while fixing scatter #75. After the scatter fix, the repro above shows only this grass error.
