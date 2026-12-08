# 89: Plane terrain draws no ground once the camera is higher than `viewDistance`

**Status:** needs-triage

**Blocked by:** None

On a plane world, `WorldTerrain` keeps a chunk only while its 3D distance from the camera, less its radius, is under
`viewDistance` (`packages/biomes/src/lod.ts:127`, default 24 km at `packages/biomes/src/terrain.ts:60`). The camera's
height counts toward that distance, so above about 24 km every chunk is culled and the frame is sky only. The terrain
demo's `?surface=plane` view at 50 km up shows no ground at all; with `terrain.set({ viewDistance: 120000 })` the same
view is full of lakes, peaks and ground cover.

- [ ] A plane world at 50 km camera height shows ground with the default options (e.g. the visible radius grows with
      camera height, or `viewDistance` is measured along the ground)
- [ ] Frame cost at 1 km and 50 km on `biomes/vanilla/terrain.html?surface=plane` is measured before and after

## Comments

- **2026-12-08** — Found while capturing common 05 at 1/5/20/50 km. Default plane at 50 km: sky only
  (`lookAt(origin, 59420, { elevation: 1 })`); with `viewDistance` 120 km the same view renders the terrain
  at about 59 fps on WebGPU.
