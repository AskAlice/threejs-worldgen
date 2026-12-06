# 03: Eliminate terrain poke-through on city roads & replace opaque minimap black blobs

**What to build:** Prevent coarse terrain mesh triangles from piercing asphalt roads in `example/city/vanilla/city.ts` and `packages/city/src/`, and replace solid `#1a1a1a` full-radius settlement discs on the 2D minimap (`population-map.ts`) with crisp thin ring outlines + center markers.

**Priority:** P0
**Photorealism Audit:** `threejs-city` (`city.ts`: 3.8/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] Street-level captures across all 6 settlement sizes in `city.html` show zero green terrain triangles poking through straight or curved asphalt carriageways or bridge approaches
- [ ] City ground displays procedural grass/soil/gravel micro-texture responding to weather (`wetness`, `snow`, `burn`) instead of flat smooth vertex colors
- [ ] Bottom-left minimap (`renderPopulationMap`) renders crisp 1–2 px outlined rings and center dots so habitability/density/road colors remain legible under cities
- [ ] `packages/city` tests and browser QA pass

## Visual Defects / Root Cause
- **Terrain poke-through (`roads.jpg`, `organic.jpg`, `city-street-zoom.png`):** `example/city/vanilla/city.ts:89` samples `worldGround` at `256×256` across `r * 3.2` (~6–12.5 m vertex spacing), whereas `DEFAULT_TERRAIN.roadOffset` (`packages/city/src/terrain.ts:38`) is only `0.12` m. Curved/banked triangles interpolate above the road crown and poke wedges through asphalt.
- **Minimap black holes:** `packages/city/src/population-map.ts:124-134` paints solid opaque `#1a1a1a` circles at full settlement radius `s.radius / px`, obscuring central planner layers.

## Implementation
- `example/city/vanilla/city.ts`: Use `WorldTerrain` (or finer terrain subdivision + road-aware shader height/micro-noise + `applyMaterialStatesTo` weather sync matching `city.options.weather`).
- `packages/city/src/terrain.ts:38` & `packages/city/src/road-mesh.ts:134-151`: Slightly raise road crown/shoulder clearance or add adaptive curb skirts so underlying ground triangles never cut through paved carriageways.
- `packages/city/src/population-map.ts:124-134`: Stroke 1–2 px city rings + small center marker dot rather than opaque solid filled circles.

## Related
- #37
