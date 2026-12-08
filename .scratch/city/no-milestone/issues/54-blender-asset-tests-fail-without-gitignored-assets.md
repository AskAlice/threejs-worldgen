# 54: Blender asset tests fail in a fresh clone (they read gitignored `scripts/blender/assets/`)

**What to build:** `npm test` should pass in a fresh clone and in CI. Today three tests in
`packages/city/test/blender-assets.test.ts` read files under `scripts/blender/assets/`, which `.gitignore:19` excludes.
They pass only in a checkout where someone ran the Blender pipeline locally. Everywhere else (new worktrees and the CI
runners for `ci.yml`, `pages.yml` and `release.yml`) they throw `ENOENT`.

**Blocked by:** None (can start immediately)

**Status:** needs-triage

- [ ] `npm test` passes in a fresh `git clone` + `npm ci` with no Blender outputs on disk
- [ ] The real-asset checks still run (and fail on bad data) wherever the assets exist, or the minimal fixtures they
  need are committed

## Evidence

Fresh worktree at 2d4cc43, `npm test`: 674/683 pass, 3 fail, all `ENOENT`:

- `blender: catalog.json has all 44 standalone GLBs with valid headers and externalized textures`
  (`blender-assets.test.ts:20`, reads `scripts/blender/assets/catalog/catalog.json`)
- `wfc: planCitySocketWfcBuildings solves deterministically against real Blender tileset.json`
  (`blender-assets.test.ts:119`, reads `scripts/blender/assets/wfc/tileset.json`)
- `wfc: planCityWfcBuildings synthesizes multiple archetypes deterministically against real Blender configset.json`

## Options (decide in triage)

- Skip with a visible reason when the asset folder is missing (`test(..., { skip: !existsSync(dir) && 'run the Blender pipeline' })`). This is the smallest change, but CI then never checks real assets.
- Commit the small JSON manifests (`catalog.json`, `tileset.json`, `configset.json`) and keep the GLBs ignored. The
  GLB-header part would then skip without the binaries.
- Fetch the assets in CI, as `scripts/fetch-assets.mjs` does for other media.

## Comments

- **2026-12-08** — Found while running the full gate for heightfield #01 and common #13 / #29 in a fresh worktree. Not
  caused by that work, which only touches `landing/` and `scripts/no-runtime-random.test.mjs`.
- **2026-12-08** — Seen again by the particles agent in a fresh worktree (681 tests, 672 pass, 3 fail, same `ENOENT`). It
  filed a duplicate as common 63, which was folded in here. It suggests the skip pattern
  `packages/wave-function-collapse/test/socket-coherence.test.ts:44` already uses (`t.skip(...)` when the file is absent).
