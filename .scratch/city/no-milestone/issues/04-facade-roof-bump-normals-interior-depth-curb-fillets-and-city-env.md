# 04: Add facade/roof PBR bump normals, interior depth, curb fillets, rooftop detail & outdoor Sky/Water/Trees to City

**What to build:** Elevate `threejs-city` from clean flat blocks to street-level photorealism by adding TSL normal bumps, recessed window/interior depth and ground-contact AO, filleted crosswalk junctions, detailed rooftop HVAC/water towers/plaza lots, and full outdoor `Sky`, `threejs-water`, tracking shadows, `threejs-trees`, and `Traffic`.

**Priority:** P1
**Photorealism Audit:** `threejs-city` (`city.ts`: 3.8/10)
**Blocked by:** #01, #02, #03
**Status:** ready-for-agent

- [ ] Facades and pitched roofs render screen-space `bump()` normal relief on brick mortar, stone courses, planks, panel seams, tiles/slates, and window recesses, plus ground-contact AO (`smoothstep(0, 1.5, v)`)
- [ ] Road intersections feature curb-filleted corners with continuous sidewalks, zebra crosswalks, and stop bars instead of oversized flat 20-gon discs (`road-mesh.ts:199-223`)
- [ ] `example/city/vanilla/city.ts` uses `threejs-sky` (`Sky` + aerial haze), `threejs-water`, camera-following shadow frustum, urban trees (`threejs-trees`), rooftop hardware silhouettes, plaza aprons on commercial/downtown lots, and ambient traffic
- [ ] `packages/city` tests, `check:options`, and browser captures (aerial & street) pass

## Visual Defects / Root Cause
- Facades & roofs (`packages/city/src/facade-material.ts`) lack `normalNode` bump relief, recessed window shadows/interior room depth, and base contact AO; `detailGeometry` (`building-mesh.ts:468-473`) uses plain cubes; `road-mesh.ts:199-223` caps junctions with flat discs that cut off sidewalks; `example/city/vanilla/city.ts` uses solid `#9cc4e4` background, static `[-900, 900]` shadows, flat `#3a6f8f` water, bare green lots (`lots.ts`), and empty streets.

## Implementation
- `packages/city/src/facade-material.ts`: Add procedural TSL `bump()` normals for masonry/wood/corrugation/roofing, subtle window interior parallax/gradient tint, and wall-base AO.
- `packages/city/src/road-mesh.ts`, `building-mesh.ts`, `lots.ts`: Fillet intersection curbs/sidewalks + crosswalk markings; enrich rooftop details (louvered HVAC fans, water tanks, chimneys) and commercial/downtown plaza paving.
- `example/city/vanilla/city.ts`: Integrate `Sky`, `Ocean`/`Rivers`, camera-tracking shadow frustum, street/park trees, and optional ambient `Traffic`.
