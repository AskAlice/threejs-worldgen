# 63: Skip Blender-asset tests when the gitignored build outputs are absent

**What to build:** `npm test` fails in any fresh checkout or worktree because three tests read gitignored Blender build outputs under `scripts/blender/assets/` unconditionally (ENOENT). Skip them when the file is missing, the way `packages/wave-function-collapse/test/socket-coherence.test.ts:44` already does with `t.skip(...)`.

**Priority:** P2
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `packages/city/test/blender-assets.test.ts` ("catalog.json has all 44 standalone GLBs…") skips when `scripts/blender/assets/` catalog is absent
- [ ] `packages/city/test/wfc-buildings.test.ts` (`planCityWfcBuildings` vs real `cfg/configset.json`, `planCitySocketWfcBuildings` vs real `wfc/tileset.json`) skip when the file is absent
- [ ] `npm test` passes in a fresh worktree with no Blender outputs; the tests still run and pass where the assets exist

## Comments
- **2026-12-08** — Seen in a fresh particles worktree: 681 tests, 672 pass, 3 fail, all `ENOENT` on `scripts/blender/assets/...` (gitignored by `.gitignore:19`). Unrelated to the particles change being tested.
