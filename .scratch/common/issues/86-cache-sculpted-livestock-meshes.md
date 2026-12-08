# 86: Cache the sculpted livestock meshes between world builds

**Status:** needs-triage
**Blocked by:** None (can start immediately).

Found while doing common 36 (R53–R56). The livestock builders in `scripts/blender/rural.py` (`cow`, `sheep`, `pig`,
`chicken`) now sculpt each animal as an SDF. Then they mesh it with OpenVDB, decimate it and run Smart UV Project on
every build. The baked textures are cached (`scripts/blender/assets/baked`, keyed by mesh, UVs and shading code), but
the geometry is not. Under the same machine load, a warm `world.py --seed 3 --check` went from about 62–68 s to
67–90 s. That is roughly +13 s, almost all of it the sheep (about 4 s each) and the cows (about 1–1.6 s each).

The sculpt is deterministic per seed, so the decimated mesh, its custom normals and its UVs can be cached next to the
baked textures. Reasonable keys are the sculpt code (`_code_key`), the seed and the decimate target.

## Acceptance

- [ ] Warm `blender -b --factory-startup --python scripts/blender/world.py -- --seed 3 --check` time is within 2 s of
      the pre-36 baseline, measured A/B under the same load
- [ ] A cache hit gives the same vertex positions, UVs and texture cache key as a fresh build
- [ ] Changing the sculpt code or the decimate target misses the cache

## Comments

- **2026-12-08** — Filed by the common 36 livestock pass. A/B logs: `check-ab.log` in that pass's shot dir.
