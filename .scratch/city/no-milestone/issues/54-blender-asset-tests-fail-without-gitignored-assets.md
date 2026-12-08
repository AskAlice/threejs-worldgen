# 54: Blender asset tests fail in a fresh clone (they read gitignored `scripts/blender/assets/`)

**What to build:** `npm test` should pass in a fresh clone and in CI. Today three tests in
`packages/city/test/blender-assets.test.ts` read files under `scripts/blender/assets/`, which `.gitignore:19` excludes.
They pass only in a checkout where someone ran the Blender pipeline locally. Everywhere else (new worktrees and the CI
runners for `ci.yml`, `pages.yml` and `release.yml`) they throw `ENOENT`.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `npm test` passes in a fresh `git clone` + `npm ci` with no Blender outputs on disk
- [x] The real-asset checks still run (and fail on bad data) wherever the assets exist, or the minimal fixtures they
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
- **2026-12-08** — Took the first option (skip with a visible reason). The three tests in
  `packages/city/test/blender-assets.test.ts` and `packages/city/test/wfc-buildings.test.ts` call `t.skip(...)` when
  their gitignored file is missing. This is the same pattern `packages/wave-function-collapse/test/socket-coherence.test.ts:44`
  uses, and the skip message names the missing path. Evidence: a fresh worktree after `npm ci` gives 689 tests, 680 pass,
  0 fail, 9 skipped. With the main checkout's `scripts/blender/assets` symlinked in, all 7 tests in both files run and
  pass, with 0 skipped. The trade-off is that CI still never checks real assets. Committing the small JSON manifests
  (`catalog.json`, `tileset.json`, `configset.json`) stays open as a follow-up if that coverage is wanted.
- **2026-12-08** — Coordinator: Alice reported pushing the missing Blender assets. Not visible yet: `git ls-remote origin` shows no new branch or commit after 2026-12-07, the shared object store has no commit touching `scripts/blender/assets/`, and `.gitignore:19` still ignores the folder. Size check for committing it: the folder is ~0.5–1 GB, and `ts_assets.json` alone is 112 MB, over GitHub's 100 MB per-file limit, so it needs Git LFS (or a release asset fetched by a script) and the ignore rule changed. Until it lands, the three asset tests skip cleanly (this ticket's fix).
- **2026-12-08** — Update: the assets are being pushed through Git LFS (1,022 files, about 635 MB) to `t3/blender-gradient-descent-building-nodes` as commits `3455d06` and `142da37`. That branch's current tip is already in `t3/photoreal-planet-atmosphere`, so merging it once the push lands brings only those two commits. Then: run the city asset tests with the real files, and close the manifest follow-up above if the commit tracks `catalog.json`, `tileset.json` and `configset.json`.
