# 116: Impostors to 1.5 km (T2)

**Status:** ready-for-agent
**Blocked by:** [114 — Far mesh and crossfade (T1)](114-far-mesh-and-crossfade.md), [115 — Scatter tile pyramid and slabs](115-scatter-tile-pyramid-and-slabs.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Bake octahedral impostors per species and variant, lazily on first use, and cache them in IndexedDB. Draw T2 out to 1.5 km (1 km on WebGL2). The ground under dense stands is darker.

## Acceptance

- [ ] Impostors are baked on first need and come from cache on reload
- [ ] T1→T2 crossfade with no pop
- [ ] Lighting on impostors matches the meshes at the hand-off distance
- [ ] Ground under stands is darker
- [ ] Gate 110 passes on both backends
