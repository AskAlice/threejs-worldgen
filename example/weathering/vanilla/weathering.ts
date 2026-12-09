import * as THREE from 'three/webgpu'
import {
  Fn,
  attribute,
  dot,
  instancedBufferAttribute,
  max,
  mix,
  modelWorldMatrix,
  normalize,
  pass,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  uniform,
  vec3,
  vec4
} from 'three/tsl'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { bloom as bloomNode } from 'three/addons/tsl/display/BloomNode.js'
import {
  SurfaceControls,
  World,
  WorldTerrain,
  bakePlanetMapsAsync,
  createPlanetTextures,
  createSample,
  earthLike,
  type LocalFrame
} from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
import { createPlanetNightLightsTexture, generatePlanetPopulationAsync, renderPlanetNightLights } from 'threejs-city'
import { Grass, presets as grassPresets, type PresetName as GrassPresetName } from 'threejs-grass'
import type { Scatter } from 'threejs-scatter'
import type { VegetationSpecies } from 'threejs-trees'
import { Sky } from 'threejs-sky'
import {
  Lightning,
  Precipitation,
  StateField,
  StateLook,
  StormDamage,
  Weather,
  WeatherAtmosphere,
  WeatherClouds,
  Wildfire,
  applyMaterialStatesTo
} from 'threejs-weathering'
import { classOf, createPanel } from '../../shared/panel'
import { DEMO_GLOBE_RADIUS } from '../../shared/globe'
import { keepAboveGround } from '../../shared/shared'
import { applyCleanChromeFromSearch, installDemoShot } from '../../shared/demo-shot'
import {
  createShaderWarmupDismiss,
  getDemoLoader,
  warmGrassAsync,
  warmRiversAsync,
  warmTerrainAsync,
  yieldToMain,
  yieldToPaint
} from '../../shared/loading'
import { detectWebGPU } from '../../shared/demo-world-config'

// threejs-weathering sandbox: seeded weather, clouds, atmosphere, wet/snowy/burnt states, rain, lightning,
// wildfire, and forests — defaults to a spherical globe (`?surface=plane` selects flat plane).
// ?webgl forces WebGL 2 (no GPU particles there); ?notrees skips the forest, ?noimpostors skips baking
// far-tree impostors, ?nowater skips the rivers and sea.
const params = new URLSearchParams(location.search)
applyCleanChromeFromSearch()
const planet = params.get('surface') !== 'plane'
const urlDistance = params.has('distance') ? Number(params.get('distance')) : NaN
const hud = document.getElementById('hud')!
const demoLoader = getDemoLoader()
const initTask = demoLoader.task('init', 15, 'Initializing WebGPU renderer…')
const mapsTask = demoLoader.task('maps', 40, 'Preparing weather & maps…')
const floraTask = demoLoader.task('flora', 30, 'Waiting to grow forest & grass…')
const waterTask = demoLoader.task('water', 15, 'Waiting for rivers & ocean…')

const hasWebGPU = await detectWebGPU(params)
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false,
  // Logarithmic, not reversed: Ocean/Rivers read scene depth through three's viewportDepthTexture (depth24plus), which cannot copy the RenderPipeline's float pass depth under reversed depth (common 83).
  logarithmicDepthBuffer: planet && hasWebGPU,
  forceWebGL: params.has('webgl') || !hasWebGPU
})
const pixelBudgetDpr = Math.max(1, Math.min(1.5, Math.sqrt(2_200_000 / Math.max(1, innerWidth * innerHeight))))
renderer.setPixelRatio(Math.min(devicePixelRatio, pixelBudgetDpr))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.AgXToneMapping
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init().catch((err) => {
  demoLoader.fail(err)
  throw err
})
initTask.done('WebGPU renderer ready')
await yieldToMain()
const isWebGPU = (renderer as unknown as { backend?: { isWebGPUBackend?: boolean } }).backend?.isWebGPUBackend === true

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(planet ? 50 : 55, innerWidth / innerHeight, 0.5, planet ? 3_000_000 : 30_000)
const world = new World(planet ? earthLike({ seed: 7, radius: DEMO_GLOBE_RADIUS, origin: [-30, -35] }) : { seed: 7 })
const height = (x: number, z: number) => world.height(x, z)

// A dry summer: the centre is wet deciduous forest, which at default cover is rarely dry enough to burn.
const weather = new Weather({ seed: 7, fronts: { coverage: planet ? -0.05 : -0.5 } }, world)
const SIZE = 1024
const field = new StateField({ size: SIZE, resolution: 128 })
const look = new StateLook({ puddles: 0.24, puddleScale: 0.55 })
const clock = { time: 13 * 3600, scale: 60, paused: false }
const shaderTime = uniform(0) // scrubbable animation time for drips and embers

let orbitControls: OrbitControls | null = null
let sphereControls: SurfaceControls | null = null
if (planet) {
  const dist = Number.isFinite(urlDistance) && urlDistance > 0 ? urlDistance : 185
  sphereControls = new SurfaceControls(camera, renderer.domElement, world, { distance: dist, minElevation: 0.05 })
  sphereControls.elevation = 0.24
  sphereControls.update()
} else {
  camera.position.set(145, height(145, -145) + 22, -145)
  orbitControls = new OrbitControls(camera, renderer.domElement)
  orbitControls.target.set(0, height(0, 0) + 4, 0)
  orbitControls.enableDamping = true
  orbitControls.maxDistance = 4000
}

hud.textContent = 'building terrain and sky…'
const terrain = await WorldTerrain.create({
  world,
  camera,
  scene,
  createWorker: () => new TerrainWorker(),
  origin: sphereControls?.origin,
  buildBudget: 32,
  jobsPerWorker: 8,
  castShadow: false,
  material: { detail: 1.5, detailScale: 1.6, detailDistance: 360, bump: 1.4 }
})

const sunDir = new THREE.Vector3(-0.64, -0.087, 0.763).normalize()
let sky: Awaited<ReturnType<typeof Sky.create>> | null = null
let sphereSun: THREE.DirectionalLight | null = null
let sphereSkyFill: THREE.DirectionalLight | null = null
let sphereAmbient: THREE.AmbientLight | null = null
let atmosphere: WeatherAtmosphere | null = null
let planetSkyEnv: {
  texture: THREE.Texture
  update: (up: THREE.Vector3, sun: THREE.Vector3) => void
  dispose: () => void
} | null = null

if (planet) {
  scene.background = new THREE.Color('#010207')
  sphereSun = new THREE.DirectionalLight('#fff5e6', 3.0)
  sphereSun.position.copy(sunDir)
  // Local-up aligned fill replaces world-+Y HemisphereLight on non-+Y latitudes.
  sphereSkyFill = new THREE.DirectionalLight('#a9cbff', 0.45)
  sphereAmbient = new THREE.AmbientLight('#4d5a6b', 0.25)
  const o0 = sphereControls!.origin
  const oLen = Math.hypot(o0[0], o0[1], o0[2]) || 1
  sphereSkyFill.position.set(o0[0] / oLen, o0[1] / oLen, o0[2] / oLen)
  scene.add(sphereSun, sphereSkyFill, sphereAmbient)

  const pmrem = new THREE.PMREMGenerator(renderer)
  const envScene = new THREE.Scene()
  const uUp = uniform(sphereSkyFill.position.clone())
  const uSun = uniform(sunDir.clone())
  const dir = normalize(positionLocal)
  const upDot = dot(dir, uUp)
  const sunDot = dot(dir, uSun)
  const skyGrad = mix(
    vec3(0.66, 0.8, 0.92),
    vec3(0.18, 0.46, 0.88),
    pow(max(smoothstep(-0.02, 0.68, upDot), 1e-4), 0.75)
  )
  const solarMie = vec3(1.0, 0.9, 0.76)
    .mul(pow(max(sunDot, 1e-4), 16).mul(0.45))
    .mul(smoothstep(-0.06, 0.12, upDot))
  const envMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false })
  envMat.colorNode = mix(vec3(0.08, 0.13, 0.18), skyGrad.add(solarMie), smoothstep(-0.12, 0.03, upDot))
  const envDome = new THREE.Mesh(new THREE.SphereGeometry(100, 24, 12), envMat)
  envScene.add(envDome)
  let envTarget: THREE.RenderTarget | null = null
  const lastUp = new THREE.Vector3()
  const lastSun = new THREE.Vector3()
  const bakeEnv = (upVec: THREE.Vector3, sunVec: THREE.Vector3) => {
    lastUp.copy(upVec)
    lastSun.copy(sunVec)
    uUp.value.copy(upVec)
    uSun.value.copy(sunVec)
    envTarget = pmrem.fromScene(envScene, 0, 0.1, 200, { size: 128, renderTarget: envTarget })
    envTarget.texture.pmremVersion++
    scene.environment = envTarget.texture
    return envTarget
  }
  const initEnv = bakeEnv(sphereSkyFill.position, sunDir)
  scene.environmentIntensity = 0.6
  planetSkyEnv = {
    texture: initEnv.texture,
    update: (upVec, sunVec) => {
      if (envTarget && lastUp.angleTo(upVec) < 0.08 && lastSun.angleTo(sunVec) < 0.04) return
      bakeEnv(upVec, sunVec)
    },
    dispose: () => {
      envDome.geometry.dispose()
      envMat.dispose()
      envTarget?.dispose()
      pmrem.dispose()
    }
  }
  addEventListener('beforeunload', () => planetSkyEnv?.dispose())

  const mapW = isWebGPU ? 2048 : 1024
  const mapH = isWebGPU ? 1024 : 512
  const baked = await bakePlanetMapsAsync(world, {
    width: mapW,
    height: mapH,
    budgetMs: 12,
    onProgress: (f, d) => mapsTask.update(f * 0.45, d)
  })
  const tex = createPlanetTextures(baked)
  const pop = await generatePlanetPopulationAsync(world, {
    seed: 7,
    budgetMs: 12,
    onProgress: (f, d) => mapsTask.update(0.45 + f * 0.25, d)
  })
  const nightTex = createPlanetNightLightsTexture(
    renderPlanetNightLights(pop, { width: mapW, height: mapH }),
    mapW,
    mapH
  )
  terrain.setPlanetMaps({
    albedoMap: tex.albedoMap,
    surfaceMaskMap: tex.surfaceMaskMap,
    nightLightsMap: nightTex,
    nightLightsIntensity: 3.4
  })

  atmosphere = new WeatherAtmosphere({ weather, camera, height: 4400, stars: 0.85, aerialStrength: 0.45 })
  scene.add(atmosphere.object)
} else {
  sky = await Sky.create({
    renderer,
    scene,
    camera,
    world,
    clock: { date: '2026-07-20T12:00:00Z', paused: true },
    observer: { latitude: 44, longitude: 0 },
    lighting: { autoExposure: true },
    clouds: { enabled: false },
    onProgress: (f, d) => mapsTask.update(f * 0.4, d)
  })
  sky.follow(orbitControls!.target)
}
await yieldToMain()

const clouds = await WeatherClouds.create({
  weather,
  camera,
  altitude: planet ? 2200 : 1400,
  coverage: -0.06,
  opacity: 0.85,
  mapWidth: planet ? 2048 : 512,
  mapHeight: planet ? 1024 : 256,
  budgetMs: 12,
  onProgress: (f, d) => mapsTask.update(0.7 + f * 0.3, d)
})
mapsTask.done('Clouds & planetary maps ready')
await yieldToMain()
scene.add(clouds.object)
if (planet) {
  terrain.setPlanetMaps({
    cloudMap: clouds.cloudMap,
    cloudShadowStrength: 0.78,
    cloudAltitude: clouds.options.altitude
  })
}

const fire = new Wildfire({
  world,
  weather,
  field,
  renderer,
  camera,
  center: [0, 0],
  size: SIZE,
  cellSize: 8,
  startTime: clock.time,
  look: { haze: { enabled: isWebGPU }, bloom: { enabled: true } }
})
scene.add(fire.object)

// The ground: the terrain's own material, weathered by the state field (wet, snow) and the fire (char, ash, glow).
const fireNodes = fire.node()
const fieldNodes = field.node()
applyMaterialStatesTo(
  terrain.material,
  { wetness: fieldNodes.wetness, snow: fieldNodes.snow, ...fireNodes },
  {
    look,
    time: shaderTime,
    upDirection: planet ? normalize(positionWorld.sub(terrain.uniforms.planetCenter)) : undefined,
    streaks: false
  }
)

// The forest: threejs-trees species where the biomes say they grow, plus Plains & Utah scrub/bunchgrass.
const species: VegetationSpecies[] = [
  {
    name: 'cottonwood',
    density: 0.24,
    group: 'broadleaf',
    maxSlope: 0.6,
    cluster: { scale: 105, threshold: 0.45, strength: 0.82 }
  },
  {
    name: 'fir',
    density: 0.3,
    group: 'conifer',
    maxSlope: 0.72,
    cluster: { scale: 160, threshold: 0.55, strength: 1 }
  },
  {
    name: 'juniper',
    density: 0.28,
    group: 'aridWoodland',
    maxSlope: 0.74,
    cluster: { scale: 80, threshold: 0.44, strength: 0.78 }
  },
  {
    name: 'pinyon',
    density: 0.25,
    group: 'aridWoodland',
    maxSlope: 0.74,
    cluster: { scale: 85, threshold: 0.46, strength: 0.78 }
  },
  {
    name: 'scrubOak',
    density: 0.28,
    group: 'aridWoodland',
    maxSlope: 0.76,
    cluster: { scale: 72, threshold: 0.44, strength: 0.75 }
  },
  {
    name: 'sagebrush',
    density: 0.44,
    group: 'shrub',
    spacing: 2.9,
    maxSlope: 0.82,
    cluster: { scale: 42, threshold: 0.38, strength: 0.72 }
  },
  {
    name: 'rabbitbrush',
    density: 0.34,
    group: 'shrub',
    spacing: 2.9,
    maxSlope: 0.82,
    cluster: { scale: 38, threshold: 0.4, strength: 0.7 }
  },
  {
    name: 'creosote',
    density: 0.22,
    group: 'shrub',
    spacing: 3.4,
    maxSlope: 0.8,
    cluster: { scale: 46, threshold: 0.44, strength: 0.68 }
  },
  {
    name: 'yucca',
    density: 0.2,
    group: 'shrub',
    spacing: 3.2,
    maxSlope: 0.8,
    cluster: { scale: 44, threshold: 0.45, strength: 0.7 }
  },
  {
    name: 'savannahGrass',
    density: 0.46,
    group: 'understory',
    spacing: 2.1,
    maxSlope: 0.84,
    cluster: { scale: 28, threshold: 0.38, strength: 0.74 }
  },
  {
    name: 'bunchgrass',
    density: 0.5,
    group: 'understory',
    spacing: 2.0,
    maxSlope: 0.86,
    cluster: { scale: 24, threshold: 0.36, strength: 0.72 }
  }
]

const frameAtFocus = (focus: readonly number[]): LocalFrame => {
  const len = Math.hypot(focus[0], focus[1], focus[2]) || 1
  const deg = 180 / Math.PI
  return world.frameAt(Math.asin(focus[1] / len) * deg, Math.atan2(focus[0], focus[2]) * deg)
}
let floraFrame: LocalFrame = planet ? frameAtFocus(sphereControls!.origin) : world.frame
const sample = createSample(8)
const waterSample = createSample(8)
const grassSample = createSample(8)
let lastWeatherSampleX = NaN
let lastWeatherSampleZ = NaN
let lastGrassSampleX = NaN
let lastGrassSampleZ = NaN
const sampleGrassCached = (lx: number, lz: number) => {
  if (lx === lastGrassSampleX && lz === lastGrassSampleZ) return grassSample
  lastGrassSampleX = lx
  lastGrassSampleZ = lz
  return sampleRaw(lx, lz, grassSample)
}
const sampleRaw = (lx: number, lz: number, out: typeof sample) => {
  if (planet) {
    const bp = floraFrame.basePoint(lx, lz)
    world.sampleAt(bp[0], bp[1], bp[2], out)
  } else {
    floraFrame.sample(lx, lz, out)
  }
  return out
}
const sampleWeatherCached = (lx: number, lz: number) => {
  if (lx === lastWeatherSampleX && lz === lastWeatherSampleZ) return sample
  lastWeatherSampleX = lx
  lastWeatherSampleZ = lz
  return sampleRaw(lx, lz, sample)
}

const SMALL_FLORA_RE = /^(sagebrush|rabbitbrush|creosote|yucca|savannahGrass|bunchgrass|fern|shrub|boulder|rock)$/
const isNearWaterFlora = (lx: number, lz: number, margin: number): boolean => {
  const seaElev = world.options.seaLevel
  for (const [dx, dz] of [
    [0, 0],
    [margin, 0],
    [-margin, 0],
    [0, margin],
    [0, -margin]
  ]) {
    const ws = dx === 0 && dz === 0 ? sampleWeatherCached(lx, lz) : sampleRaw(lx + dx, lz + dz, waterSample)
    if (ws.elevation < seaElev + 0.85) return true
    if (!Number.isNaN(ws.waterLevel) && ws.elevation <= ws.waterLevel + 0.65) return true
    if (ws.river > 0.012) return true
  }
  return false
}

const best: Record<string, number> = {}
for (const b of world.options.biomes)
  for (const e of b.scatter) best[e.species] = Math.max(best[e.species] ?? 0, e.probability)
const biomeDensity = (name: string, x: number, z: number) => {
  const isSmall = SMALL_FLORA_RE.test(name)
  if (!planet && !isSmall && Math.hypot(x - camera.position.x, z - camera.position.z) < 22) return 0
  if (isNearWaterFlora(x, z, isSmall ? 1.8 : 4.8)) return 0
  const bs = sampleWeatherCached(x, z)
  const aboveSea = bs.elevation - world.options.seaLevel
  if (aboveSea < (isSmall ? 0.9 : 1.8)) return 0
  if (bs.temperature < world.options.ground.snowTemperature) return 0
  let d = 0
  for (let k = 0; k < bs.count; k++) {
    const e = world.options.biomes[bs.biomes[k]].scatter.find((s) => s.species === name)
    if (e) d += bs.weights[k] * e.probability
  }
  if (d > 0) return Math.min(1, d / (best[name] || 1))
  const shoreFactor = THREE.MathUtils.smoothstep(aboveSea, 1.0, 3.2)
  if (name === 'sagebrush' || name === 'bunchgrass' || name === 'savannahGrass') return 0.34 * shoreFactor
  if (name === 'rabbitbrush' || name === 'creosote' || name === 'yucca') return 0.2 * shoreFactor
  if (name === 'juniper' || name === 'pinyon' || name === 'scrubOak')
    return 0.14 * THREE.MathUtils.smoothstep(aboveSea, 2.5, 8.5)
  if (name === 'cottonwood' && bs.valley > 0.15) return 0.2 * THREE.MathUtils.smoothstep(aboveSea, 1.8, 4.0)
  return 0
}
// One burn value per tree: sampled at the instance's origin, not per vertex (threejs-trees drops whole leaf cards
// by comparing burn with a per-card random, so a value that varies across one card would tear it).
const origins = new WeakMap<THREE.BufferAttribute, THREE.InstancedInterleavedBuffer>()
const instanceOriginXZ = Fn((builder: any) => {
  const object = builder.object
  // Impostors carry their position in an instanced attribute; mesh levels in the instance matrix.
  if (builder.geometry?.hasAttribute('scatterPosition'))
    return modelWorldMatrix.mul(vec4(attribute('scatterPosition', 'vec4').xyz, 1)).xz
  const im = object?.instanceMatrix as THREE.InstancedBufferAttribute | undefined
  if (!im || im.array.length === 0) return positionWorld.xz
  let ib = origins.get(im)
  if (!ib) origins.set(im, (ib = new THREE.InstancedInterleavedBuffer(im.array, 16, 1)))
  const data = ib
  let seen = -1
  const sync = uniform(0).onObjectUpdate(() => {
    if (im.version !== seen) {
      seen = im.version
      data.needsUpdate = true
    }
    return 0
  })
  return modelWorldMatrix.mul(vec4((instancedBufferAttribute(data as any, 'vec3', 16, 12) as any).add(sync), 1)).xz
})
let scatter: Scatter | null = null
let setTreeEnvironment: typeof import('threejs-trees').setTreeEnvironment | null = null
if (!params.has('notrees')) {
  hud.textContent = 'growing trees…'
  // Loaded on demand, so ?notrees runs without the forest packages.
  const [{ Scatter, disposeLayers }, trees] = await Promise.all([import('threejs-scatter'), import('threejs-trees')])
  setTreeEnvironment = trees.setTreeEnvironment
  const layers = await trees.createVegetationLayers({
    species,
    variants: 1,
    seed: 7,
    simplifiedDetail: 0.25,
    castShadow: true,
    renderer: params.has('impostors') ? renderer : null,
    lodDistances: [65, 165, 480],
    impostor: { mode: 'octahedral', frames: 4, size: 128, hemisphere: true, alphaTest: 0.5 },
    onProgress: (done, total, d) => floraTask.update((total > 0 ? done / total : 1) * 0.55, d),
    density: biomeDensity,
    weather: {
      wetness: fieldNodes.wetness,
      snow: fieldNodes.snow,
      ...(planet ? {} : { burn: fire.node(instanceOriginXZ() as any).burn }),
      damage: fieldNodes.damage
    }
  })
  scatter = await Scatter.createAsync({
    camera,
    scene,
    frame: planet ? floraFrame : undefined,
    origin: sphereControls?.origin ?? [0, 0, 0],
    terrain: (lx, lz) => floraFrame.height(lx, lz),
    layers,
    seed: 7,
    maxDistance: 260,
    buildBudget: 2,
    warmupMs: 700,
    onProgress: (f, d) => floraTask.update(0.55 + f * 0.2, d)
  })
  addEventListener('beforeunload', () => {
    scatter?.dispose()
    disposeLayers(layers)
  })
}

const biomeTintTable = new Float32Array(world.options.biomes.length * 3)
{
  const baseStyle = grassPresets.plainsPrairie
  const bc0 = new THREE.Color(baseStyle.baseColor)
  const bc1 = new THREE.Color(baseStyle.tipColor)
  const bm = [bc0.r * 0.45 + bc1.r * 0.55, bc0.g * 0.45 + bc1.g * 0.55, bc0.b * 0.45 + bc1.b * 0.55]
  const tc0 = new THREE.Color()
  const tc1 = new THREE.Color()
  const gc = new THREE.Color()
  for (let i = 0; i < world.options.biomes.length; i++) {
    const b = world.options.biomes[i]
    const pName = (
      b.grass.preset && b.grass.preset in grassPresets ? b.grass.preset : 'plainsPrairie'
    ) as GrassPresetName
    const st = grassPresets[pName]
    tc0.set(st.baseColor)
    tc1.set(st.tipColor)
    gc.set(b.groundTint)
    const tr = (tc0.r * 0.45 + tc1.r * 0.55) * 0.72 + bm[0] * gc.r * 1.25 * 0.28
    const tg = (tc0.g * 0.45 + tc1.g * 0.55) * 0.72 + bm[1] * gc.g * 1.25 * 0.28
    const tb = (tc0.b * 0.45 + tc1.b * 0.55) * 0.72 + bm[2] * gc.b * 1.25 * 0.28
    biomeTintTable[i * 3] = Math.min(1.4, Math.max(0.82, (tr + 0.04) / (bm[0] + 0.04)))
    biomeTintTable[i * 3 + 1] = Math.min(1.4, Math.max(0.82, (tg + 0.04) / (bm[1] + 0.04)))
    biomeTintTable[i * 3 + 2] = Math.min(1.4, Math.max(0.82, (tb + 0.04) / (bm[2] + 0.04)))
  }
}
const grassColorOut: [number, number, number] = [1, 1, 1]
const grass = params.has('nograss')
  ? null
  : await Grass.create({
      camera,
      scene,
      renderer,
      frame: planet ? floraFrame : undefined,
      origin: sphereControls?.origin ?? [0, 0, 0],
      terrain: (lx, lz) => {
        const gs = sampleGrassCached(lx, lz)
        if (gs.elevation < world.options.seaLevel + 1.15) return NaN
        if (!Number.isNaN(gs.waterLevel) && gs.elevation <= gs.waterLevel + 0.85) return NaN
        if (gs.river > 0.008) return NaN
        if (gs.temperature < world.options.ground.snowTemperature) return NaN
        return floraFrame.height(lx, lz)
      },
      sun: planet ? sphereSun : sky!.sun,
      preset: planet ? 'utahSteppe' : 'plainsPrairie',
      type: 'blades',
      detail: 'ambient',
      tileSize: 25,
      maxDistance: 95,
      bladeWidth: 0.048,
      lods: [
        { distance: 12, density: 1, segments: 2 },
        { distance: 32, density: 0.35, segments: 1 },
        { distance: 65, density: 0.12, segments: 1 },
        { distance: 95, density: 0.04, segments: 1 }
      ],
      maxBladeHeight: 0.34,
      cameraClearance: 2.6,
      maxSlope: 0.82,
      buildBudget: 2,
      onProgress: (f, d) => floraTask.update(0.75 + f * 0.25, d),
      density: (lx, lz) => {
        const gs = sampleGrassCached(lx, lz)
        const aboveSea = gs.elevation - world.options.seaLevel
        const aboveWater = Number.isNaN(gs.waterLevel) ? Infinity : gs.elevation - gs.waterLevel
        if (aboveSea < 1.15 || aboveWater < 0.85 || gs.river > 0.008) return 0
        const seaFade = THREE.MathUtils.smoothstep(aboveSea, 1.15, 2.5)
        const waterFade = Number.isNaN(gs.waterLevel) ? 1 : THREE.MathUtils.smoothstep(aboveWater, 0.85, 1.7)
        const snowFade = THREE.MathUtils.smoothstep(
          gs.temperature,
          world.options.ground.snowTemperature,
          world.options.ground.snowTemperature + 3.0
        )
        let cov = 0
        for (let k = 0; k < gs.count; k++) {
          const b = world.options.biomes[gs.biomes[k]]
          if (b?.grass.preset) cov += gs.weights[k] * b.grass.coverage
        }
        const baseCov = cov > 0.02 ? Math.max(cov, 0.72) : 0.68
        return Math.min(1, baseCov * seaFade * waterFade * snowFade)
      },
      sampleColor: (lx, lz) => {
        const gs = sampleGrassCached(lx, lz)
        let r = 0,
          g = 0,
          b = 0,
          wSum = 0
        for (let k = 0; k < gs.count; k++) {
          const idx = gs.biomes[k]
          const w = gs.weights[k]
          r += biomeTintTable[idx * 3] * w
          g += biomeTintTable[idx * 3 + 1] * w
          b += biomeTintTable[idx * 3 + 2] * w
          wSum += w
        }
        if (wSum > 1e-4) {
          grassColorOut[0] = r / wSum
          grassColorOut[1] = g / wSum
          grassColorOut[2] = b / wSum
        } else {
          grassColorOut[0] = grassColorOut[1] = grassColorOut[2] = 1
        }
        return grassColorOut
      }
    })
if (grass) addEventListener('beforeunload', () => grass.dispose())
floraTask.done('Vegetation ready')
await yieldToMain()
// Water: threejs-water ocean and rivers (active on plane and below 8 km on planet; ?nowater skips them).
let planetOcean: Awaited<ReturnType<typeof import('threejs-water').Ocean.create>> | null = null
let planetRivers: Awaited<ReturnType<typeof import('threejs-water').Rivers.create>> | null = null
if (!params.has('nowater')) {
  const { Ocean, Rivers } = await import('threejs-water')
  if (planet) {
    planetOcean = await Ocean.create({
      camera,
      scene,
      renderer,
      world,
      sun: sphereSun!,
      origin: sphereControls!.origin,
      environment: planetSkyEnv?.texture ?? null
    })
    planetRivers = await Rivers.create({
      camera,
      scene,
      renderer,
      world,
      sun: sphereSun!,
      origin: sphereControls!.origin,
      maxDistance: 1200,
      buildBudget: 3,
      environment: planetSkyEnv?.texture ?? null,
      onProgress: (f, d) => waterTask.update(f, d)
    })
  } else {
    await Ocean.create({ camera, scene, renderer, world, sun: sky!.sun })
    await Rivers.create({
      camera,
      scene,
      renderer,
      world,
      sun: sky!.sun,
      onProgress: (f, d) => waterTask.update(f, d)
    })
  }
}
waterTask.done('Water systems ready')
await yieldToMain()
const storms = new StormDamage(weather, { field })

const rain = new Precipitation({ weather, camera })
const lightning = new Lightning({ weather, camera, radius: 4000 })
lightning.onStrike((s) => {
  if (Math.abs(s.x) < SIZE / 2 && Math.abs(s.z) < SIZE / 2) hud.dataset.strike = `${s.x.toFixed(0)}, ${s.z.toFixed(0)}`
})
scene.add(rain.object, lightning.object)

// Post: unified HDR bloom on the scene pass for both plane and sphere views (keeps lightning bloom active if fire bloom is toggled off).
const pipeline = new THREE.RenderPipeline(renderer)
let lightningBloom: ReturnType<typeof bloomNode> | null = null
const buildPipeline = () => {
  const color = pass(scene, camera).getTextureNode('output')
  if (fire.look.bloom.enabled) {
    lightningBloom = null
    pipeline.outputNode = fire.bloom(color)
  } else {
    lightningBloom = bloomNode(color, 0, 0.35, 1.1)
    pipeline.outputNode = color.add(lightningBloom)
  }
  pipeline.needsUpdate = true
}
buildPipeline()
Object.assign(window, {
  world,
  weather,
  field,
  fire,
  rain,
  lightning,
  storms,
  clock,
  scene,
  camera,
  controls: sphereControls ?? orbitControls,
  renderer,
  pipeline,
  sky,
  clouds,
  atmosphere,
  terrain,
  scatter,
  grass
}) // for the console
installDemoShot({ camera, controls: sphereControls ?? orbitControls, scene, renderer })

// Shift-click: ignite where the cursor ray meets the ground (marched against the world's height).
const ray = new THREE.Raycaster(),
  pointer = new THREE.Vector2(),
  at = new THREE.Vector3()
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!e.shiftKey) return
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1)
  ray.setFromCamera(pointer, camera)
  for (let d = 0; d < 6000; d += 2) {
    at.copy(ray.ray.direction).multiplyScalar(d).add(ray.ray.origin)
    if (at.y <= height(at.x, at.z)) {
      fire.ignite(at.x, at.z, 6)
      break
    }
  }
})

// Panel: every option of every class, plus time and a few presets.
const gui = createPanel([
  {
    name: 'threejs-weathering',
    classes: [
      classOf('Weather', weather, weather.options, {
        skip: ['seed', 'direction'],
        ranges: { coverage: [-1, 1, 0.01], temperatureOffset: [-30, 30, 0.5], chance: [0, 1, 0.01] }
      }),
      classOf('Precipitation', rain, rain.options, { skip: ['override', 'seed'] }),
      classOf('Lightning', lightning, lightning.options),
      {
        ...classOf(
          'Wildfire',
          fire,
          { ...fire.options, look: fire.look },
          {
            skip: [
              'ignitions',
              'species',
              'grassPresets',
              'lines',
              'center',
              'size',
              'cellSize',
              'startTime',
              'seed',
              'resolution'
            ]
          }
        ),
        onChange: (path, value) => {
          fire.set(path.reduceRight<any>((v, k) => ({ [k]: v }), value))
          if (path.join('.') === 'look.bloom.enabled') buildPipeline()
        }
      },
      classOf('WeatherClouds', clouds, clouds.options, { skip: ['surface', 'radius', 'mapWidth', 'mapHeight'] }),
      ...(atmosphere
        ? [
            classOf('WeatherAtmosphere', atmosphere, atmosphere.options, {
              skip: ['surface', 'radius', 'spaceColor'],
              ranges: { height: [1000, 30_000, 100], mieG: [0, 0.95, 0.01], stars: [0, 2, 0.05] }
            })
          ]
        : []),
      classOf('StateLook', look, look.options),
      classOf('StormDamage', storms, storms.options)
    ]
  }
])
const ui = { surface: planet ? 'sphere' : 'plane' }
const sandbox = gui.addFolder('sandbox')
sandbox
  .add(ui, 'surface', ['plane', 'sphere'])
  .name('surface (reloads)')
  .onChange((v: string) => {
    location.search = `?surface=${v === 'sphere' ? 'sphere' : 'plane'}`
  })
sandbox.add(clock, 'scale', 0, 3600, 1).name('time scale (s per s)')
sandbox.add(clock, 'paused')
sandbox
  .add(clock, 'time', 0, 30 * 86400, 60)
  .name('time (scrub)')
  .listen()
const preset = (input: Parameters<Weather['set']>[0]) => () => weather.set(input)
sandbox.add({ clear: preset({ fronts: { coverage: -0.8 }, temperatureOffset: 0 }) }, 'clear')
sandbox.add({ rain: preset({ fronts: { coverage: 0.9 }, temperatureOffset: 0 }) }, 'rain')
sandbox.add({ snow: preset({ fronts: { coverage: 0.9 }, temperatureOffset: -16 }) }, 'snow')
sandbox.add(
  { thunderstorm: preset({ fronts: { coverage: 0.2 }, temperatureOffset: 12, storms: { chance: 1 } }) },
  'thunderstorm'
)
sandbox.add({ gale: preset({ wind: { speed: 28, gustiness: 0.8 } }) }, 'gale')
sandbox.add({ 'ignite centre': () => fire.ignite(0, 0, 10) }, 'ignite centre')

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

let last = performance.now()
let fps = 60
let skyHour = -1,
  skyCloud = -1,
  skyFog = -1,
  slow = 0,
  lastWindSpeed = -1
const tint: [number, number, number] = [1, 1, 1]
const tintColor = new THREE.Color()
const precipLight = new THREE.Color()
const skyFillColor = new THREE.Color('#8cb5e8')
const nightFillColor = new THREE.Color('#4a6494')
const flashLightColor = new THREE.Color()
const sunTintColor = new THREE.Color()
const camUp = new THREE.Vector3()
const applyPrecipLighting = (r: number, g: number, b: number) => {
  let lr = r,
    lg = g,
    lb = b
  if (lightning.flash > 0) {
    flashLightColor.set(lightning.options.flash.color)
    const f = lightning.flash * 2.2
    lr += flashLightColor.r * f
    lg += flashLightColor.g * f
    lb += flashLightColor.b * f
  }
  const peak = Math.max(lr, lg, lb)
  if (peak > 1e-5) precipLight.setRGB(lr / peak, lg / peak, lb / peak)
  else precipLight.copy(nightFillColor)
  rain.setLighting(precipLight, peak)
}
await warmTerrainAsync(terrain, 64)
if (planetRivers) await warmRiversAsync(planetRivers, 250)
scatter?.setOrigin(sphereControls?.origin ?? [0, 0, 0], floraFrame)
for (let i = 0; i < 4; i++) {
  scatter?.update(16)
  await yieldToMain()
}
grass?.setOrigin(sphereControls?.origin ?? [0, 0, 0], floraFrame)
await warmGrassAsync(grass, 200)
if (demoLoader.visible && !demoLoader.failed) {
  demoLoader.set(0.98, 'Compiling WebGPU shaders…')
  await yieldToPaint()
}
const loaderDismiss = createShaderWarmupDismiss(demoLoader, renderer, 4)
renderer.setAnimationLoop(() => {
  const now = performance.now()
  const dt = Math.min(0.1, (now - last) / 1000)
  fps = fps * 0.95 + (1 / Math.max(1e-3, dt)) * 0.05
  last = now
  if (!clock.paused) clock.time += dt * clock.scale
  shaderTime.value = clock.time % 3600
  if (sphereControls) {
    sphereControls.update()
    terrain.setOrigin(sphereControls.origin)
    planetOcean?.setOrigin(sphereControls.origin)
    planetRivers?.setOrigin(sphereControls.origin)
    rain.setOrigin(sphereControls.origin)
    lightning.setOrigin(sphereControls.origin)
    clouds.setOrigin(sphereControls.origin)
    atmosphere?.setOrigin(sphereControls.origin)
    field.setOrigin(sphereControls.origin)
    fire.setOrigin(sphereControls.origin)
    if (planetOcean) {
      const d = sphereControls.distance
      const op = 1 - THREE.MathUtils.smoothstep(d, 5500, 8000)
      planetOcean.uniforms.opacity.value = op
      planetOcean.object.visible = op > 0.005
    }
    if (planetRivers) planetRivers.object.visible = sphereControls.distance < 8000
    const nearSurface = sphereControls.distance < 3200
    if (scatter) scatter.object.visible = nearSurface
    if (grass) grass.object.visible = nearSurface
    if (nearSurface) {
      if (
        Math.hypot(
          sphereControls.origin[0] - floraFrame.origin[0],
          sphereControls.origin[1] - floraFrame.origin[1],
          sphereControls.origin[2] - floraFrame.origin[2]
        ) > 2200
      ) {
        floraFrame = frameAtFocus(sphereControls.origin)
      }
      setTreeEnvironment?.({ sun: sphereSun })
      scatter?.setOrigin(sphereControls.origin, floraFrame)
      grass?.setOrigin(sphereControls.origin, floraFrame)
    }
  } else {
    orbitControls!.update()
    keepAboveGround(camera, height, 2)
  }

  field.updateFromWeather(weather, clock.time, 1)
  field.update()
  // Drops and splashes move in real seconds; at `clock.scale` every splash would respawn each frame (weathering 03).
  rain.update(clock.time, now / 1000)
  lightning.update(clock.time)
  storms.update(clock.time)
  scatter?.update()

  const w = rain.sample
  const hour = (clock.time % 86400) / 3600
  if (planet) {
    const dayAngle = (((clock.time - 13 * 3600) / 86400) * Math.PI * 2) % (Math.PI * 2)
    const az = -0.7 + dayAngle
    const el = -0.087
    sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize()
    sphereSun!.position.copy(sunDir)
    terrain.setPlanetFrame(
      [-sphereControls!.origin[0], -sphereControls!.origin[1], -sphereControls!.origin[2]],
      world.options.radius,
      [sunDir.x, sunDir.y, sunDir.z]
    )
    clouds.setSunDirection(sunDir).setLightningFlash(lightning.flash).update(clock.time)
    terrain.uniforms.cloudOffset.value = clouds.driftOffset
    atmosphere?.setSunDirection(sunDir).setLightningFlash(lightning.flash).update()
    camUp
      .set(
        camera.position.x + sphereControls!.origin[0],
        camera.position.y + sphereControls!.origin[1],
        camera.position.z + sphereControls!.origin[2]
      )
      .normalize()
    sphereSkyFill?.position.copy(camUp)
    planetSkyEnv?.update(camUp, sunDir)
    const ndotl = camUp.dot(sunDir)
    const dayWeight = THREE.MathUtils.smoothstep(ndotl, -0.1, 0.25)
    const dayTerm = dayWeight * (1 - 0.42 * w.cloudCover)
    const nightTerm = (1 - dayWeight) * 0.32
    atmosphere!.sunTint(ndotl, sunTintColor)
    applyPrecipLighting(
      sunTintColor.r * dayTerm * 0.78 + skyFillColor.r * dayWeight * 0.28 + nightFillColor.r * nightTerm,
      sunTintColor.g * dayTerm * 0.78 + skyFillColor.g * dayWeight * 0.28 + nightFillColor.g * nightTerm,
      sunTintColor.b * dayTerm * 0.78 + skyFillColor.b * dayWeight * 0.28 + nightFillColor.b * nightTerm
    )
  } else if (sky) {
    if (Math.abs(hour - skyHour) > 0.01) {
      sky.setTimeOfDay(hour)
      skyHour = hour
    }
    if (now - slow > 2000) {
      slow = now
      const fog = Math.round((0.00015 + w.fog * 0.01 + Math.min(1, w.precipitation / 10) * 0.003) * 1e5) / 1e5
      if (fog !== skyFog) {
        sky.set({ lighting: { fogDensity: fog } })
        skyFog = fog
      }
      if (Math.abs(w.cloudCover - skyCloud) > 0.08) {
        skyCloud = w.cloudCover
        clouds.set({ coverage: (w.cloudCover - 0.5) * 0.6 })
      }
    }
    sky.update(0)
    clouds.setSunDirection(sky.sun.position).setLightningFlash(lightning.flash).update(clock.time)
    // The fire lights its smoke with the clear sun...
    fire.update(clock.time, 8, dt)
    fire.sunTransmittance(orbitControls!.target.x, orbitControls!.target.z, tint)
    sky.sun.color.multiply(tintColor.setRGB(0.4 + 0.6 * tint[0], 0.4 + 0.6 * tint[1], 0.4 + 0.6 * tint[2]))
    const sunFrac = Math.min(1, sky.sun.intensity / 3.4) * (1 - 0.42 * w.cloudCover)
    const skyAmbient = (1 - sky.night) * 0.32 * (1 - 0.3 * w.cloudCover)
    const moonFrac = (sky.moonLight.intensity / 0.35) * 0.28
    const nightTerm = sky.night * 0.32
    const fog = sky.lighting?.fogColor
    const fogR = fog ? Math.min(1, fog[0] * 0.45) : skyFillColor.r
    const fogG = fog ? Math.min(1, fog[1] * 0.45) : skyFillColor.g
    const fogB = fog ? Math.min(1, fog[2] * 0.45) : skyFillColor.b
    applyPrecipLighting(
      sky.sun.color.r * sunFrac + fogR * skyAmbient + sky.moonLight.color.r * moonFrac + nightFillColor.r * nightTerm,
      sky.sun.color.g * sunFrac + fogG * skyAmbient + sky.moonLight.color.g * moonFrac + nightFillColor.g * nightTerm,
      sky.sun.color.b * sunFrac + fogB * skyAmbient + sky.moonLight.color.b * moonFrac + nightFillColor.b * nightTerm
    )
    setTreeEnvironment?.({ sun: sky.sun, windStrength: Math.min(1.5, w.windSpeed / 12) })
    if (Math.abs(w.windSpeed - lastWindSpeed) > 0.8) {
      lastWindSpeed = w.windSpeed
      grass?.set({
        wind: {
          strength: Math.min(1.15, 0.25 + w.windSpeed / 12),
          speed: 0.7 + w.windSpeed / 12,
          direction: [w.windX || 1, w.windZ || 0.25]
        }
      })
    }
  }
  if (planet) fire.update(clock.time, 8, dt)

  if (lightningBloom) lightningBloom.strength.value = lightning.flash > 0 ? 0.35 * Math.min(1, lightning.flash) : 0
  loaderDismiss.beforeRender()
  pipeline.render()
  loaderDismiss.afterRender()

  const s = fire.sim.stats
  const day = Math.floor(clock.time / 86400),
    hh = Math.floor(hour),
    mm = Math.floor((clock.time % 3600) / 60)
  hud.textContent = `${fps.toFixed(0)} fps · day ${day} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ×${clock.scale}
${w.type} ${w.precipitation.toFixed(1)} mm/h · cloud ${(w.cloudCover * 100).toFixed(0)}% · ${w.temperature.toFixed(1)} °C · humidity ${(w.humidity * 100).toFixed(0)}%
wind ${w.windSpeed.toFixed(1)} m/s (gust ${w.gust.toFixed(1)}) · storm ${w.storm.toFixed(2)} · fog ${w.fog.toFixed(2)}${hud.dataset.strike ? ` · last strike ${hud.dataset.strike}` : ''}
fire: ${s.burning} burning · ${s.burnt} burnt · ${s.regrowing} regrowing · ${(s.consumed / 1000).toFixed(0)} t fuel burnt · smoke ${(fire.uniforms.smokeOcclusion.value * 100).toFixed(0)}%`
})
