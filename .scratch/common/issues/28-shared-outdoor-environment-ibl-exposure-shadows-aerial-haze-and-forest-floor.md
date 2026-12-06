# 28: Rebalance shared outdoor IBL, exposure, shadow range, sun-aware aerial haze & forest floor in example/shared

**What to build:** Upgrade `createEnvironment()` and `createGroundMaterial()` in `example/shared/shared.ts` so `grass`, `corn`, and `scatter` share balanced sky IBL and exposure (eliminating crushed `#000` roots and white horizon blowouts), wider/cascaded shadows without abrupt rectangle seams, sun-aware aerial perspective, and a weather-reactive PBR forest floor when no grass is active.

**Priority:** P0
**Photorealism Audit:** Shared by `threejs-grass`, `threejs-grass · corn`, and `threejs-scatter + trees` (3.5–5.2/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `createEnvironment()` raises `scene.environmentIntensity` (`0.22 -> ~0.55–0.7`) and tunes `toneMappingExposure` (`0.6 -> ~0.85–0.95`) + sky turbidity so foreground roots keep bounce detail while skies don't clip flat white
- [ ] Directional shadow coverage extends seamlessly beyond `±40 m` (cascaded shadow maps or `±90–120 m` with `4096²` texels and soft edge falloff), eliminating sharp diagonal shadow-box cutoffs (`scatter/placement.jpg`)
- [ ] Uniform `FogExp2` upgrades to sun-aware aerial perspective (warm forward Mie glow toward sun, cool Rayleigh blue away, altitude attenuation)
- [ ] Non-grass `createGroundMaterial()` accepts forest/weather uniforms and renders procedural PBR soil, moss, fallen pine needles/leaf litter, world-space normal bump, and live `wetness`/`snow`/`burn` response (replacing constant `vec3(0.05, 0.09, 0.02)`)

## Visual Defects / Root Cause
- `example/shared/shared.ts`: `createEnvironment` (`environmentIntensity: 0.22`, `toneMappingExposure: 0.6`, static `±40 m` shadow frustum, uniform `#aebfcc` fog) causes pitch-black foliage cavities, clipped white skies, and visible square shadow cutoffs.
- `example/shared/shared.ts:createGroundMaterial`: Returns a flat constant olive `vec3(0.05, 0.09, 0.02)` in non-grass demos (`scatter.ts:45`) and never reacts to snow or fire burn.

## Implementation
- `example/shared/shared.ts`: Rebalance `createEnvironment()` lighting/IBL/exposure, widen or cascade shadow maps, add directional aerial perspective, and convert the forest `createGroundMaterial` path into a weather-reactive multi-layer PBR soil/needle/moss shader.
- `example/scatter/vanilla/scatter.ts`: Pass `treeUniforms` into `createGroundMaterial()` across forest and lineup views.

## Related
- scatter #80, grass #01, trees #01
