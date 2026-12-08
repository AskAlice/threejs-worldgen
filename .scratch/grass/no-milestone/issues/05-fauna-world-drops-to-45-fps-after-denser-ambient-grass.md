# 05: Fauna `?world` drops from 60 to ~45 fps on WebGPU after the denser ambient grass (grass #03)

**Status:** ready-for-agent

**Blocked by:** None (can start immediately).

Grass #03 raised the mid-distance ambient grass densities (0.42 at 20 m, 0.16 at 50 m, 0.05 at 110 m) so land reads as
grass past the blades. In `fauna/vanilla/fauna.html?world` the ambient grass instance count roughly doubled
(about 61k to 130k), and WebGPU fps fell from 60 to about 45.4 (`?world&webgl` measured 59.9). Every other demo held
its fps. The forest map's floor is 60 fps WebGPU / 30 fps WebGL2 on the reference GPU.

- [ ] `fauna.html?world` back to ≥ 58 fps WebGPU (median of 3 side-by-side runs against HEAD, quiet GPU), WebGL2 ≥ 30
- [ ] The land still reads as grass past the blades (compare against `shots/p6-grass/ba-others.jpg`): fix the cost, not by
  reverting #03's look (e.g. per-demo instance budget, cheaper far ambient LOD, or turf carrying more of the far band)
- [ ] No fps regression in water, city, scatter, vehicles, grass demos

## Comments

- **2026-12-08** — Filed by the coordinator from the grass #03 report (merge ab5034f). The agent measured on a shared GPU;
  only side-by-side runs are meaningful.
