import {
  Color,
  DataTexture,
  LinearFilter,
  MeshStandardNodeMaterial,
  RGBAFormat,
  Vector2,
  Vector3,
  type Node
} from 'three/webgpu'
import {
  Fn,
  If,
  abs,
  asin,
  atan,
  attribute,
  cameraPosition,
  clamp,
  dFdx,
  dFdy,
  distance,
  dot,
  float,
  log2,
  max,
  mix,
  modelWorldMatrix,
  mx_noise_float,
  normalGeometry,
  normalView,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  positionLocal,
  positionView,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl'
import { CURVATURE_NORMAL_SCALE } from './chunk.ts'
import { FAR_DETAIL_OCTAVES, MID_DETAIL_BAND, OCTAVE_FULL, OCTAVE_ZERO } from './detail.ts'
import { SEA_BANDS } from './seabed.ts'

/** How the terrain is coloured. */
export type TerrainDebug = 'none' | 'biomes' | 'lod' | 'splat'

/** Look of the terrain surface. All values are live through the returned uniforms. */
export interface TerrainMaterialOptions {
  /** Debug view: `biomes` (biome map colours), `lod` (tint by quadtree level), `splat` (rock/snow/sand/wet). */
  debug: TerrainDebug
  /** Strength of the procedural colour variation and micro bumps (0 = flat vertex colours). */
  detail: number
  /** Scale multiplier of the detail noise (higher = finer). */
  detailScale: number
  /** Distance over which detail fades out, metres. */
  detailDistance: number
  /** Bump strength of the micro relief. */
  bump: number
  /** Overall brightness multiplier of the ground colour. */
  brightness: number
  /** Saturation multiplier of the ground colour (1 = as generated). */
  saturation: number
  /** Draw as wireframe. */
  wireframe: boolean
}

/** Default terrain look. */
export const DEFAULT_TERRAIN_MATERIAL: TerrainMaterialOptions = {
  debug: 'none',
  detail: 1,
  detailScale: 1,
  detailDistance: 220,
  bump: 1,
  brightness: 1,
  saturation: 1,
  wireframe: false
}

/**
 * Creates the uniforms behind a terrain material. Exported so the {@link TerrainUniforms} type is
 * documented in full; `WorldTerrain` creates and updates them for you.
 */
const blankPlanetTex = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, RGBAFormat)
blankPlanetTex.minFilter = LinearFilter
blankPlanetTex.magFilter = LinearFilter
blankPlanetTex.needsUpdate = true

export function createTerrainUniforms(o: TerrainMaterialOptions = DEFAULT_TERRAIN_MATERIAL) {
  return {
    /** Detail strength. */
    detail: uniform(o.detail),
    /** Detail noise scale. */
    detailScale: uniform(o.detailScale),
    /** Detail fade distance, metres. */
    detailDistance: uniform(o.detailDistance),
    /** Bump strength. */
    bump: uniform(o.bump),
    /** Brightness multiplier. */
    brightness: uniform(o.brightness),
    /** Saturation multiplier. */
    saturation: uniform(o.saturation),
    /** Slope (rise/run) where bare rock takes over (synced from the world's `ground.rockSlope`). */
    rockSlope: uniform(0.85),
    /** Temperature (°C) below which snow settles (synced from `ground.snowTemperature`). */
    snowTemperature: uniform(-3),
    /** Height band around sea level that is sand, metres (synced from `ground.sandBand`). */
    sandBand: uniform(1.2),
    /** Rock colour (linear). */
    rockColor: uniform(new Color('#7a756e')),
    /** Snow colour (linear). */
    snowColor: uniform(new Color('#f2f5f8')),
    /** Sand colour (linear). */
    sandColor: uniform(new Color('#d8c393')),
    /** Mud colour (linear). */
    mudColor: uniform(new Color('#3f3a2c')),
    /** Turquoise of shallow shelves below the waterline (linear). */
    shelfColor: uniform(new Color('#2f9e93')),
    /** Blue-green of the mid depths (linear). */
    slopeColor: uniform(new Color('#1a6b74')),
    /** Dark blue of the deep ocean (linear). */
    abyssColor: uniform(new Color('#0b3247')),
    /** Planet centre in render space (`-origin`). */
    planetCenter: uniform(new Vector3(0, 0, 0)),
    /** Planet radius, metres. */
    planetRadius: uniform(60_000),
    /** Unit direction to the sun in world space. */
    sunDirection: uniform(new Vector3(0.6, 0.55, 0.35).normalize()),
    /** Sun light colour (linear). */
    sunColor: uniform(new Color('#fff5e4')),
    /** 1 = blend baked equirectangular day/roughness planet maps from orbit. */
    usePlanetMaps: uniform(0),
    /** Baked equirectangular day/albedo map. */
    albedoMap: texture(blankPlanetTex),
    /** Baked equirectangular PBR mask (`R = water`, `G = roughness`, `B = elev`, `A = snow`). */
    surfaceMaskMap: texture(blankPlanetTex),
    /** Width of `albedoMap` / `surfaceMaskMap` for seam-free explicit mip selection. */
    planetMapWidth: uniform(1024),
    /** 1 = enable emissive night-side city lights. */
    useNightLights: uniform(0),
    /** Baked equirectangular city night-lights map. */
    nightLightsMap: texture(blankPlanetTex),
    /** Width of `nightLightsMap`. */
    nightLightsWidth: uniform(2048),
    /** Emissive strength of night-side city lights. */
    nightLightsIntensity: uniform(2.4),
    /** Tint of night-side city lights (linear). */
    nightLightsColor: uniform(new Color('#ffbd72')),
    /** 1 = cast cloud shadows onto sunlit planet terrain and dim night lights under cloud decks. */
    useClouds: uniform(0),
    /** Baked equirectangular cloud map (`R = density`). */
    cloudMap: texture(blankPlanetTex),
    /** Width of `cloudMap`. */
    cloudMapWidth: uniform(1024),
    /** Strength of cloud shadows cast onto sunlit ground (`0..1`). */
    cloudShadowStrength: uniform(0.62),
    /** Cloud layer altitude above planet radius, metres (used for sun-angle shadow parallax). */
    cloudAltitude: uniform(1800),
    /** Cloud longitudinal drift offset, radians. */
    cloudOffset: uniform(0)
  }
}

/** Uniforms behind a terrain material, for live tweaks. */
export type TerrainUniforms = ReturnType<typeof createTerrainUniforms>

// Screen-space bump from a procedural height (Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU").
function perturbNormal(height: Node<'float'>, scale: Node<'float'>) {
  const sx = dFdx(positionView)
  const sy = dFdy(positionView)
  const n = normalView
  const r1 = sy.cross(n)
  const r2 = n.cross(sx)
  const det = sx.dot(r1)
  const dh = vec2(dFdx(height), dFdy(height)).mul(scale)
  const grad = det.sign().mul(dh.x.mul(r1).add(dh.y.mul(r2)))
  return det.abs().mul(n).sub(grad).normalize()
}

/**
 * The terrain's node material: per-vertex biome soil colours, per-pixel rock / snow / sand / mud from
 * slope, temperature, height and rivers, then procedural detail that depends on the ground (rock
 * grain, snow sparkle, sand ripples, wet darkening) and micro bumps, all
 * fading out with distance so far LODs don't shimmer. Each chunk mesh must set
 * `userData.detailOffset` (its centre modulo the detail period, a `Vector3`), `userData.level` and
 * `userData.morphRange` (`Vector2(splitDistance, parentSplitDistance)`, the geomorph band).
 */
export function createTerrainMaterial(input: Partial<TerrainMaterialOptions> = {}): {
  material: MeshStandardNodeMaterial
  uniforms: TerrainUniforms
  setDebug: (debug: TerrainDebug) => void
} {
  const o = { ...DEFAULT_TERRAIN_MATERIAL, ...input }
  const u = createTerrainUniforms(o)
  const material = new MeshStandardNodeMaterial({ wireframe: o.wireframe })
  material.name = 'WorldTerrain'

  // Continuous detail coordinates: chunk-local position + the chunk's centre modulo a period (float32-safe at planet scale).
  const offset = uniform(new Vector3()).onObjectUpdate(({ object }) => object?.userData.detailOffset)
  const level = uniform(0).onObjectUpdate(({ object }) => object?.userData.level ?? 0)
  const p = positionLocal.add(offset).mul(u.detailScale)

  const base = attribute<'vec3'>('color', 'vec3')
  const climate = attribute<'vec4'>('climate', 'vec4')
  const biome = attribute<'vec3'>('biomeColor', 'vec3')

  // Heightfield curvature packed into vertex normal length (`1 ± CURVATURE_NORMAL_SCALE`),
  // evaluated in the vertex stage so triangles interpolate a smooth continuous scalar.
  const curvature = clamp(
    varying(normalGeometry.length(), 'v_terrainCurvature').sub(1).div(CURVATURE_NORMAL_SCALE),
    -1,
    1
  )
  const cavity = clamp(curvature.negate(), 0, 1)
  const ridge = clamp(curvature, 0, 1)

  // Geomorph: a chunk starts on its parent level's surface and refines to its own as the camera closes in,
  // so a level swap morphs instead of snapping. `morphPosition` is the per-vertex offset to the parent
  // surface (see `ChunkData`). The blend uses the vertex's own distance, so neighbouring chunks of the same
  // level compute the same factor at a shared vertex and still meet.
  const morph = attribute<'vec3'>('morphPosition', 'vec3')
  const morphRange = uniform(new Vector2(0, -1)).onObjectUpdate(({ object }) => object?.userData.morphRange)
  const refine = smoothstep(
    morphRange.y,
    morphRange.x,
    distance(modelWorldMatrix.mul(positionGeometry), cameraPosition)
  )
  material.positionNode = positionLocal.add(morph.mul(refine.oneMinus()))

  const fade = smoothstep(u.detailDistance, u.detailDistance.mul(0.25), distance(positionWorld, cameraPosition)).mul(
    u.detail
  )

  // Mid-scale ground detail (~7 m and ~30 m features) that survives to a few kilometres, so the ground
  // does not blur into flat biome colour between the metre-scale detail and the far LODs.
  // Distance bands: near detail inside `detailDistance`, mid detail out to 14×, far detail beyond.
  // Mid and far are complements, so their opacities sum to one where they hand over (660 m → 3.1 km).
  const midBand = smoothstep(
    u.detailDistance.mul(MID_DETAIL_BAND.fadeEnd),
    u.detailDistance.mul(MID_DETAIL_BAND.fadeStart),
    distance(positionWorld, cameraPosition)
  )
  const farBand = midBand.oneMinus()
  const midFade = midBand.mul(u.detail)
  const mid = Fn(() => {
    const n = float(0).toVar()
    If(midFade.greaterThan(0.002), () => {
      n.assign(mx_noise_float(p.mul(0.03)).add(mx_noise_float(p.mul(0.14)).mul(0.5)))
    })
    return n
  })()

  // Five noise lookups, only for fragments close enough to show them: broad patches, rock grain, sand
  // ripples (warped by the patches) and snow sparkle. Far fragments skip all of it.
  const noise = Fn(() => {
    const n = vec4(0).toVar()
    If(fade.greaterThan(0.002), () => {
      const patches = mx_noise_float(p.mul(0.08))
        .mul(0.5)
        .add(mx_noise_float(p.mul(0.6)).mul(0.25))
      const grain = mx_noise_float(p.mul(3.1))
      const ripple = mx_noise_float(vec3(p.x.mul(0.9), patches.mul(3), p.z.mul(4.5)))
      const sparkle = smoothstep(0.82, 0.95, mx_noise_float(p.mul(37)))
      n.assign(vec4(patches, grain, ripple, sparkle))
    })
    return n
  })()
  const patches = noise.x,
    grain = noise.y,
    ripple = noise.z,
    sparkle = noise.w

  // Far detail: world-anchored octaves at 2.4 km / 760 m / 240 m, so aerial views keep mid-scale
  // texture (striations, sediment fans, snow fields) instead of flat per-vertex biome colour. The
  // coordinates are the chunk centre reduced modulo a 256 km period, so the field is continuous
  // across chunks, independent of the floating origin (no swim), and in float32 range. Each octave is
  // band-limited by the pixel footprint, so the near-LOD-fine octaves disappear rather than shimmer.
  // Screen-space pixel footprint (metres) and planetary direction derivatives evaluated once in
  // uniform control flow so WGSL fragment rules are always satisfied.
  const pxFootprint = dFdx(positionLocal).length().max(dFdy(positionLocal).length())
  const bodyDir = normalize(positionWorld.sub(u.planetCenter))
  const dBody = dFdx(bodyDir).length().max(dFdy(bodyDir).length())
  const triRaw = pow(abs(normalWorldGeometry), 4)
  const triW = triRaw.div(max(triRaw.x.add(triRaw.y).add(triRaw.z), 1e-4))

  const farOffset = uniform(new Vector3()).onObjectUpdate(({ object }) => object?.userData.farOffset)
  const farDetail = Fn(() => {
    const n = float(0).toVar()
    If(farBand.mul(u.detail).greaterThan(0.002), () => {
      const f = positionLocal.add(farOffset)
      for (const o of FAR_DETAIL_OCTAVES) {
        const w = smoothstep(o.wavelength * OCTAVE_FULL, o.wavelength * OCTAVE_ZERO, pxFootprint).oneMinus()
        n.assign(n.add(mx_noise_float(f.mul(1 / o.wavelength)).mul(w.mul(o.amplitude))))
      }
    })
    return n
  })()
    .mul(farBand)
    .mul(u.detail)

  // Ground overrides per pixel (smooth, noise-broken edges at any LOD): steep → rock, cold → snow,
  // near the waterline → sand, along rivers → mud.
  const aboveSea = climate.x,
    temperature = climate.y,
    river = climate.z,
    slope = climate.w
  const rock = smoothstep(u.rockSlope.mul(0.7), u.rockSlope, slope.add(patches.mul(0.25)).add(farDetail.mul(0.08)))
  const snow = smoothstep(
    u.snowTemperature.add(1.5),
    u.snowTemperature.sub(1.5),
    temperature.add(patches.mul(3)).add(farDetail.mul(3))
  ).mul(smoothstep(1.8, 1.2, slope))
  // Talus scree aprons collect at cliff bases and steep gullies below the sheer rock threshold.
  const talusSlope = smoothstep(
    u.rockSlope.mul(0.42),
    u.rockSlope.mul(0.78),
    slope.add(cavity.mul(0.22)).add(patches.mul(0.16)).add(farDetail.mul(0.12))
  )
  const talus = talusSlope.mul(smoothstep(u.rockSlope.mul(1.35), u.rockSlope.mul(0.85), slope)).mul(snow.oneMinus())
  // Noise that breaks the sand and seabed band edges at every range, in metres. `patches` fades out
  // past `detailDistance` (its lookup is gated on `fade`), which left the aerial bands as bare
  // iso-height contours stepping along the mesh chords; `farDetail` is its world-anchored,
  // pixel-band-limited complement, so the break survives out to any range without shimmer or crawl.
  const sandJitter = patches
    .mul(u.sandBand)
    .mul(0.6)
    .add(farDetail.mul(u.sandBand.mul(0.8)))
  const sandFade = smoothstep(35, 4, pxFootprint)
  const sand = smoothstep(u.sandBand, u.sandBand.mul(0.3), aboveSea.abs().add(sandJitter))
    .mul(rock.oneMinus())
    .mul(sandFade)
  const wet = river.mul(0.85)

  // Below the waterline the ground reads turquoise → blue-green → dark with depth. Depth is evaluated
  // per fragment from that fragment's height above the sea (negative = below) plus the same
  // range-independent noise, so the smoothsteps are never a pure function of the interpolated vertex
  // height (which would draw the bands along the triangle interpolation at coarse aerial LODs).
  // Mirrors `seabedWeights`.
  const depth = aboveSea.negate().add(patches.mul(u.sandBand).add(farDetail.mul(2.5)))
  const submerge = smoothstep(0, 1.5, depth)
  const shelf = smoothstep(0, SEA_BANDS.shelf, depth)
  const abyss = smoothstep(SEA_BANDS.slope, SEA_BANDS.abyss, depth)
  const wShallow = submerge.mul(shelf.oneMinus())
  const wSlope = submerge.mul(shelf).mul(abyss.oneMinus())
  const wDeep = submerge.mul(shelf).mul(abyss)
  const seabed = u.shelfColor.mul(wShallow).add(u.slopeColor.mul(wSlope)).add(u.abyssColor.mul(wDeep))

  // Triplanar sedimentary rock strata, vertical fracture joints, and talus scree clasts,
  // Nyquist-attenuated by `pxFootprint` so distant mountain ranges stay crisp without aliasing.
  const strataDetail = Fn(() => {
    const out = vec4(0, 0, 0, 0).toVar()
    If(max(rock, talus).mul(submerge.oneMinus()).mul(u.detail).greaterThan(0.002), () => {
      const warpedElev = aboveSea.add(farDetail.mul(16)).add(mid.mul(midFade).mul(3.5)).add(patches.mul(2.4))

      const wMacro = smoothstep(14, 5.5, pxFootprint)
      const wMed = smoothstep(3.2, 1.3, pxFootprint)
      const wFine = smoothstep(0.75, 0.3, pxFootprint)

      const macroBeds = sin(warpedElev.mul(0.26))
        .mul(0.65)
        .add(sin(warpedElev.mul(0.59).add(1.3)).mul(0.35))
      const medBeds = sin(warpedElev.mul(1.12).add(macroBeds.mul(0.65)))
        .mul(0.6)
        .add(sin(warpedElev.mul(2.35)).mul(0.4))
      const fineBeds = sin(warpedElev.mul(4.6).add(medBeds.mul(0.5)))

      const strata = macroBeds.mul(wMacro).mul(0.46).add(medBeds.mul(wMed).mul(0.34)).add(fineBeds.mul(wFine).mul(0.2))

      const triScale = smoothstep(45, 8, pxFootprint)
      const tp = p.mul(0.22)
      const bedX = mx_noise_float(vec3(tp.z.mul(0.55), warpedElev.mul(0.28), 1.3))
      const bedY = mx_noise_float(vec3(tp.x.mul(0.9), 2.7, tp.z.mul(0.9)))
      const bedZ = mx_noise_float(vec3(tp.x.mul(0.55), warpedElev.mul(0.28), 7.9))
      const triBed = bedX.mul(triW.x).add(bedY.mul(triW.y)).add(bedZ.mul(triW.z)).mul(triScale)

      const crackX = mx_noise_float(vec3(tp.z.mul(2.4), tp.y.mul(0.45), 4.1))
      const crackY = mx_noise_float(vec3(tp.x.mul(1.6), 5.3, tp.z.mul(1.6)))
      const crackZ = mx_noise_float(vec3(tp.x.mul(2.4), tp.y.mul(0.45), 11.7))
      const crackField = crackX.mul(triW.x).add(crackY.mul(triW.y)).add(crackZ.mul(triW.z))
      const crack = smoothstep(0.18, 0.0, abs(crackField)).mul(smoothstep(18, 2.5, pxFootprint))

      const scree = float(0).toVar()
      If(fade.mul(talus).greaterThan(0.002), () => {
        const sp = p.mul(1.9)
        const sx = mx_noise_float(vec3(sp.z, sp.y, 13.7))
        const sy = mx_noise_float(vec3(sp.x, 17.1, sp.z))
        const sz = mx_noise_float(vec3(sp.x, sp.y, 23.3))
        const coarse = sx.mul(triW.x).add(sy.mul(triW.y)).add(sz.mul(triW.z))
        const fineClast = mx_noise_float(p.mul(5.2))
        scree.assign(abs(coarse).mul(1.4).sub(0.55).add(fineClast.mul(0.45)))
      })

      out.assign(vec4(strata, triBed, crack, scree))
    })
    return out
  })()

  const strata = strataDetail.x,
    triBed = strataDetail.y,
    crack = strataDetail.z,
    scree = strataDetail.w

  const warmRock = vec3(1.18, 1.03, 0.87).mul(u.rockColor)
  const coolRock = vec3(0.79, 0.83, 0.89).mul(u.rockColor)
  const seamRock = vec3(1.24, 1.2, 1.13).mul(u.rockColor)
  const strataMix = smoothstep(-0.4, 0.45, strata.add(farDetail.mul(0.25)))
  const seamMask = smoothstep(0.35, 0.82, strata)
  let stratifiedRock = mix(coolRock, warmRock, strataMix)
  stratifiedRock = mix(stratifiedRock, seamRock, seamMask.mul(0.45))
  stratifiedRock = stratifiedRock.mul(float(1).add(triBed.mul(0.24))).mul(float(1).sub(crack.mul(0.38)))
  const shadedRock = mix(u.rockColor, stratifiedRock, u.detail)

  const talusTone = mix(
    u.rockColor.mul(0.74),
    u.rockColor.mul(1.12),
    smoothstep(-0.35, 0.45, scree.add(patches.mul(0.3)))
  )
  const talusMask = talus.mul(rock.oneMinus()).mul(u.detail)

  let ground = mix(base, u.mudColor, wet)
  ground = mix(ground, u.sandColor, sand)
  ground = mix(ground, talusTone, talusMask.mul(0.72))
  ground = mix(ground, shadedRock, rock)
  ground = mix(ground, u.snowColor, snow)
  ground = ground.mul(submerge.oneMinus()).add(seabed)
  const variation = float(1).add(patches.mul(0.22)).add(grain.mul(rock).mul(0.18)).add(ripple.mul(sand).mul(0.08))
  let color = ground.mul(mix(float(1), variation, fade))
  color = color.mul(mid.mul(midFade).mul(0.22).add(1))
  // Kilometre-scale brightness variation; farDetail already carries the far-band opacity and detail strength.
  color = color.mul(farDetail.mul(0.18).add(1))
  color = color.mul(mix(float(1), float(0.6), wet.mul(0.6)))
  color = color.add(vec3(sparkle.mul(snow).mul(fade).mul(0.6)))
  const lum = color.dot(vec3(0.2126, 0.7152, 0.0722))
  color = mix(vec3(lum), color, u.saturation).mul(u.brightness)

  // Spherical planet equirectangular maps: blended smoothly in as pixel footprint exceeds ~12 m,
  // using explicit mip level from continuous 3D `bodyDir` derivatives to avoid antimeridian mip seams.
  const equirect = (dir: Node<'vec3'>) =>
    vec2(
      atan(dir.x, dir.z)
        .div(2 * Math.PI)
        .add(0.5),
      asin(clamp(dir.y, -1, 1))
        .div(Math.PI)
        .add(0.5)
    )
  const explicitLod = (width: Node<'float'>) => clamp(log2(max(dBody.mul(width).div(2 * Math.PI), 1e-4)), 0, 8)
  const planetUv = equirect(bodyDir)
  const planetLod = explicitLod(u.planetMapWidth).mul(u.usePlanetMaps)
  const planetBlend = u.usePlanetMaps.mul(smoothstep(12, 90, pxFootprint))

  // Ridge-valley cavity AO and sunlit ridge crest accentuation (tapered softly into orbital map range).
  const cavityStrength = float(1).sub(planetBlend.mul(0.65))
  const cavityAO = float(1).sub(cavity.mul(0.36).mul(cavityStrength))
  const ridgeLit = smoothstep(-0.08, 0.45, dot(normalWorldGeometry, u.sunDirection))
  const ridgeAccent = float(1).add(ridge.mul(0.18).mul(ridgeLit).mul(cavityStrength))
  color = color.mul(cavityAO).mul(ridgeAccent)
  const albedoTex = u.albedoMap.sample(planetUv).level(planetLod)
  const maskTex = u.surfaceMaskMap.sample(planetUv).level(planetLod)
  const mapLum = albedoTex.rgb.dot(vec3(0.2126, 0.7152, 0.0722))
  const orbitalAlbedo = mix(vec3(mapLum), albedoTex.rgb, 1.18).mul(u.brightness).mul(0.95)
  color = mix(color, orbitalAlbedo, planetBlend)

  const ndotl = dot(bodyDir, u.sunDirection)
  const cloudDriftU = u.cloudOffset.div(2 * Math.PI)
  const cloudUv = vec2(planetUv.x.sub(cloudDriftU), planetUv.y)
  const tangentSun = u.sunDirection.sub(bodyDir.mul(ndotl))
  const shadowDir = normalize(bodyDir.add(tangentSun.mul(u.cloudAltitude.div(max(u.planetRadius, 100)))))
  const shadowEquirect = equirect(shadowDir)
  const shadowUv = vec2(shadowEquirect.x.sub(cloudDriftU), shadowEquirect.y)
  const cloudLod = explicitLod(u.cloudMapWidth).mul(u.useClouds)
  const cloudShadowSample = u.cloudMap.sample(shadowUv).level(cloudLod).r
  const cloudCoverSample = u.cloudMap.sample(cloudUv).level(cloudLod).r
  const shadowLight = float(1).sub(
    cloudShadowSample
      .mul(u.cloudShadowStrength)
      .mul(u.useClouds)
      .mul(smoothstep(0, 0.25, ndotl))
  )
  color = color.mul(shadowLight)

  const nlLod = explicitLod(u.nightLightsWidth).mul(u.useNightLights)
  const nlSample = u.nightLightsMap.sample(planetUv).level(nlLod)
  const nightMask = smoothstep(0.08, -0.12, ndotl)
  const orbitalNightFade = smoothstep(40, 160, pxFootprint)
  const cloudOcc = float(1).sub(cloudCoverSample.mul(u.useClouds).mul(0.72))
  material.emissiveNode = nlSample.rgb
    .mul(u.nightLightsColor)
    .mul(u.nightLightsIntensity)
    .mul(nightMask)
    .mul(orbitalNightFade)
    .mul(cloudOcc)
    .mul(u.useNightLights)

  const lodTint = vec3(level.mul(12.9898), level.mul(78.233), level.mul(37.719))
    .sin()
    .mul(43758.5453)
    .fract()
    .mul(0.7)
    .add(0.3)
  const views: Record<TerrainDebug, Node<'vec3'>> = {
    none: color,
    biomes: biome,
    lod: lodTint.mul(ground.add(0.25)),
    splat: vec3(rock.add(snow), snow.add(sand), snow.add(wet))
  }
  // Debug views swap the colour node (one recompile) instead of branching per fragment.
  const setDebug = (debug: TerrainDebug) => {
    material.colorNode = views[debug] ?? views.none
    material.needsUpdate = true
  }
  setDebug(o.debug)

  const baseRoughness = clamp(
    float(0.95)
      .sub(wet.mul(0.45))
      .sub(snow.mul(0.2))
      .sub(sparkle.mul(snow).mul(0.4))
      .add(cavity.mul(0.05))
      .add(crack.mul(rock).mul(0.05)),
    0.15,
    1
  )
  material.roughnessNode = clamp(mix(baseRoughness, maskTex.g, planetBlend), 0.1, 1)
  material.metalnessNode = float(0)

  // Micro relief bump from the same noise, plus stratified rock ledges, fractures, and talus scree.
  const rockRelief = strata
    .mul(0.75)
    .add(triBed.mul(0.55))
    .sub(crack.mul(0.65))
    .mul(rock)
    .add(scree.mul(talus).mul(0.6))
    .mul(submerge.oneMinus())
    .mul(u.detail)
  const height = patches
    .mul(0.6)
    .add(grain.mul(rock.mul(0.5).add(0.15)))
    .add(ripple.mul(sand).mul(0.4))
  material.normalNode = perturbNormal(
    height.mul(fade).add(mid.mul(midFade).mul(0.5)).add(farDetail.mul(0.25)).add(rockRelief),
    u.bump.mul(0.05)
  )

  return { material, uniforms: u, setDebug }
}

/** Sets an sRGB `#rrggbb` colour on a three `Color` (helper for GUIs). */
export function setColor(target: Color, hex: string): Color {
  return target.set(hex)
}
