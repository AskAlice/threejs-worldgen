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
  bakePlanetMaps,
  createPlanetTextures,
  createSample,
  earthLike
} from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
import { createPlanetNightLightsTexture, generatePlanetPopulation, renderPlanetNightLights } from 'threejs-city'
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

// threejs-weathering sandbox: seeded weather, clouds, atmosphere, wet/snowy/burnt states, rain, lightning,
// wildfire, and forests — defaults to a spherical globe (`?surface=plane` selects flat plane).
// ?webgl forces WebGL 2 (no GPU particles there); ?notrees skips the forest, ?noimpostors skips baking
// far-tree impostors, ?nowater skips the rivers and sea.
const params = new URLSearchParams(location.search)
applyCleanChromeFromSearch()
const planet = params.get('surface') !== 'plane'
const urlDistance = params.has('distance') ? Number(params.get('distance')) : NaN
const hud = document.getElementById('hud')!
const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
const hasWebGPU = !params.has('webgl') && gpu !== undefined && (await gpu.requestAdapter()) !== null
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false,
  reversedDepthBuffer: planet && hasWebGPU,
  forceWebGL: params.has('webgl') || !hasWebGPU
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.AgXToneMapping
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init()
const isWebGPU = (renderer as unknown as { backend?: { isWebGPUBackend?: boolean } }).backend?.isWebGPUBackend === true

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(planet ? 50 : 55, innerWidth / innerHeight, 0.5, planet ? 3_000_000 : 30_000)
const world = new World(planet ? earthLike({ seed: 7, radius: DEMO_GLOBE_RADIUS, origin: [-30, -35] }) : { seed: 7 })
const height = (x: number, z: number) => world.height(x, z)

// A dry summer: the centre is wet deciduous forest, which at default cover is rarely dry enough to burn.
const weather = new Weather({ seed: 7, fronts: { coverage: planet ? -0.05 : -0.5 } }, world)
const SIZE = 1024
const field = new StateField({ size: SIZE, resolution: 128 })
const look = new StateLook()
const clock = { time: 13 * 3600, scale: 60, paused: false }
const shaderTime = uniform(0) // scrubbable animation time for drips and embers

let orbitControls: OrbitControls | null = null
let sphereControls: SurfaceControls | null = null
if (planet) {
  const dist = Number.isFinite(urlDistance) && urlDistance > 0 ? urlDistance : 550
  sphereControls = new SurfaceControls(camera, renderer.domElement, world, { distance: dist, minElevation: 0.05 })
  sphereControls.update()
} else {
  camera.position.set(-260, height(-260, 260) + 90, 260)
  orbitControls = new OrbitControls(camera, renderer.domElement)
  orbitControls.target.set(0, height(0, 0) + 5, 0)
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
  castShadow: !planet,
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

  const baked = bakePlanetMaps(world, { width: 2048, height: 1024 })
  const tex = createPlanetTextures(baked)
  const pop = generatePlanetPopulation(world, { seed: 7 })
  const nightTex = createPlanetNightLightsTexture(
    renderPlanetNightLights(pop, { width: 2048, height: 1024 }),
    2048,
    1024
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
    clouds: { enabled: false }
  })
  sky.follow(orbitControls!.target)
}

const clouds = new WeatherClouds({
  weather,
  camera,
  altitude: planet ? 2200 : 1400,
  coverage: -0.06,
  opacity: 0.85,
  mapWidth: planet ? 2048 : 512,
  mapHeight: planet ? 1024 : 256
})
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

// The forest: threejs-trees species where the biomes say they grow, wet / snowy / burnt / damaged from the same states.
const species: VegetationSpecies[] = [
  { name: 'oak', density: 0.32, group: 'broadleaf', cluster: { scale: 120, threshold: 0.45, strength: 0.9 } },
  { name: 'beech', density: 0.26, group: 'broadleaf', cluster: { scale: 120, threshold: 0.45, strength: 0.9 } },
  { name: 'maple', density: 0.22, group: 'broadleaf', cluster: { scale: 100, threshold: 0.5, strength: 0.8 } },
  { name: 'fir', density: 0.3, cluster: { scale: 160, threshold: 0.55, strength: 1 } },
  { name: 'shrub', density: 0.3, cluster: { scale: 40, threshold: 0.5, strength: 0.7 } },
  { name: 'fern', density: 0.45, cluster: { scale: 25, threshold: 0.45, strength: 0.8 } },
  { name: 'boulder', density: 0.12 },
  { name: 'rock', density: 0.15 }
]
const sample = createSample(8)
const best: Record<string, number> = {}
for (const b of world.options.biomes)
  for (const e of b.scatter) best[e.species] = Math.max(best[e.species] ?? 0, e.probability)
const biomeDensity = (name: string, x: number, z: number) => {
  world.sample(x, z, sample)
  if (sample.waterLevel > sample.elevation - 0.3) return 0
  let d = 0
  for (let k = 0; k < sample.count; k++) {
    const e = world.options.biomes[sample.biomes[k]].scatter.find((s) => s.species === name)
    if (e) d += sample.weights[k] * e.probability
  }
  return Math.min(1, d / (best[name] || 1))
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
if (!params.has('notrees') && !planet) {
  hud.textContent = 'growing trees…'
  // Loaded on demand, so ?notrees runs without the forest packages.
  const [{ Scatter, disposeLayers }, trees] = await Promise.all([import('threejs-scatter'), import('threejs-trees')])
  setTreeEnvironment = trees.setTreeEnvironment
  const layers = await trees.createVegetationLayers({
    species,
    variants: 2,
    seed: 7,
    simplifiedDetail: 0.35,
    castShadow: true,
    renderer: params.has('noimpostors') ? null : renderer,
    density: biomeDensity,
    weather: {
      wetness: fieldNodes.wetness,
      snow: fieldNodes.snow,
      burn: fire.node(instanceOriginXZ() as any).burn,
      damage: fieldNodes.damage
    }
  })
  scatter = Scatter.create({ camera, scene, terrain: height, layers, seed: 7, maxDistance: 1400 })
  addEventListener('beforeunload', () => {
    scatter?.dispose()
    disposeLayers(layers)
  })
}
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
      maxDistance: 3000,
      environment: planetSkyEnv?.texture ?? null
    })
  } else {
    await Ocean.create({ camera, scene, renderer, world, sun: sky!.sun })
    await Rivers.create({ camera, scene, renderer, world, sun: sky!.sun })
  }
}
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
  scatter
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
  slow = 0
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
  } else {
    orbitControls!.update()
    keepAboveGround(camera, height, 2)
  }

  field.updateFromWeather(weather, clock.time, 3)
  field.update()
  rain.update(clock.time)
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
  }
  if (planet) fire.update(clock.time, 8, dt)

  if (lightningBloom) lightningBloom.strength.value = lightning.flash > 0 ? 0.35 * Math.min(1, lightning.flash) : 0
  pipeline.render()

  const s = fire.sim.stats
  const day = Math.floor(clock.time / 86400),
    hh = Math.floor(hour),
    mm = Math.floor((clock.time % 3600) / 60)
  hud.textContent = `${fps.toFixed(0)} fps · day ${day} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ×${clock.scale}
${w.type} ${w.precipitation.toFixed(1)} mm/h · cloud ${(w.cloudCover * 100).toFixed(0)}% · ${w.temperature.toFixed(1)} °C · humidity ${(w.humidity * 100).toFixed(0)}%
wind ${w.windSpeed.toFixed(1)} m/s (gust ${w.gust.toFixed(1)}) · storm ${w.storm.toFixed(2)} · fog ${w.fog.toFixed(2)}${hud.dataset.strike ? ` · last strike ${hud.dataset.strike}` : ''}
fire: ${s.burning} burning · ${s.burnt} burnt · ${s.regrowing} regrowing · ${(s.consumed / 1000).toFixed(0)} t fuel burnt · smoke ${(fire.uniforms.smokeOcclusion.value * 100).toFixed(0)}%`
})
