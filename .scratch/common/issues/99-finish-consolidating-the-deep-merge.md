# 99: Finish consolidating the options deep merge

**What to build:** `7ba390e` moved the shared options deep merge into threejs-heightfield (`packages/heightfield/src/merge.ts`,
which skips `__proto__`, `constructor` and `prototype`), and city's `mergeOptions`, particles and weathering use it. Seven
private copies remain, none skipping those keys:

- `packages/biomes/src/world.ts` (`merge`)
- `packages/city/src/population-model.ts` (`merge`)
- `packages/props/src/props.ts` and `packages/props/src/roads.ts` (`merge`)
- `packages/sky/src/util.ts` (`merge`, exported internally)
- `packages/vehicles/src/fleet.ts` and `packages/vehicles/src/exhaust.ts` (`merge`)

They can't pollute `Object.prototype`: each copies the nested object before recursing, and sky's plain-object check rejects
the prototype itself. But an input with a `__proto__` key (options from a URL or a GUI) still swaps the prototype of the
resolved options object, and the copies already differ in small ways (array cloning, `null` handling). Replace each with
the heightfield `merge` where the package already depends on threejs-heightfield. Otherwise decide whether to add that
dependency (it has no dependencies of its own, so no cycle is possible).

**Blocked by:** None (can start immediately).

**Status:** open

**Type:** refactor

- [ ] Each listed copy is replaced by the heightfield `merge`, or kept with a stated reason
- [ ] Any behaviour difference (array cloning, `null`, non-plain objects such as `Color`) is checked against each package's tests
- [ ] A `__proto__` key in options leaves the resolved object's prototype unchanged, in every package that takes options
- [ ] Typecheck, `npm test` and `npm run build:site` pass

## Comments

- **2026-12-06** — Found while auditing unmerged branches. `arch/shared-deep-merge` (`db1e2c0`, 2026-11-06) did the same
  consolidation with the helper in threejs-biomes. It's superseded by `7ba390e` (heightfield), conflicts with `main` in all
  five files it touches, and covers none of the copies listed above, so don't merge it; redo the remaining copies against `main`.
- **2026-12-06** — `arch/shared-deep-merge` and its worktree are deleted; `db1e2c0` stays reachable through the reflog for a while if needed.
- **2026-12-10** — Filed on alice-mac as common 28 in a commit that never left that machine (`d335a5f`). Renumbered to 99 when it was merged, because `main` already had tickets numbered 28.
