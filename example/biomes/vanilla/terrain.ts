import * as THREE from 'three/webgpu'
import {
  World,
  WorldTerrain,
  SurfaceControls,
  renderWorldMap,
  createSample,
  earthLike,
  bakePlanetMaps,
  createPlanetTextures,
  type LocalFrame,
  type MapMode,
  type PlanetTextures,
  type WorldInput
} from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
import { generatePlanetPopulation, renderPlanetNightLights, createPlanetNightLightsTexture } from 'threejs-city'
import { Weather, WeatherAtmosphere, WeatherClouds } from 'threejs-weathering'
import { Lakes, Ocean, Rivers, WaterPrepass, computeHydrology } from 'threejs-water'
import { patch } from '../../shared/options-gui'
import { classOf, createPanel } from '../../shared/panel'

// threejs-biomes sandbox: every World and terrain option live, flat world or planet, ant to orbit.
// `?embed`: chrome-less live hero mode for the landing page (no UI, slow deterministic orbit, play/pause via postMessage).
// `?surface=plane|sphere`, `?distance=<m>`, `?lat=<deg>`, `?lon=<deg>`, `?sun=<deg>` set initial framing.
const params = new URLSearchParams(location.search)
const embed = params.has('embed')
const planet = params.get('surface') !== 'plane'
const urlDistance = params.has('distance') ? Number(params.get('distance')) : NaN
const urlLat = params.has('lat') ? Number(params.get('lat')) : NaN
const urlLon = params.has('lon') ? Number(params.get('lon')) : NaN
const urlSun = params.has('sun') ? Number(params.get('sun')) : NaN
const urlView = params.get('view')

const renderer = new THREE.WebGPURenderer({
  antialias: true,
  reversedDepthBuffer: true,
  forceWebGL: params.has('webgl')
})
renderer.toneMapping = THREE.AgXToneMapping
renderer.toneMappingExposure = 1.05
document.body.appendChild(renderer.domElement)
await renderer.init()
// Size after init, so the first presented frame is already at the final resolution.
renderer.setPixelRatio(Math.min(devicePixelRatio, embed ? 1 : 1.5))
renderer.setSize(innerWidth, innerHeight)

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(embed ? 48 : 52, innerWidth / innerHeight, 0.1, 1e7)

const originLat = Number.isFinite(urlLat) ? urlLat : 16
const originLon = Number.isFinite(urlLon) ? urlLon : -14
const worldInput: WorldInput = planet
  ? earthLike({ seed: 7, radius: 60_000, origin: [originLat, originLon] })
  : { seed: 7 }
const world = new World(worldInput)

const initialDistance =
  Number.isFinite(urlDistance) && urlDistance > 0 ? urlDistance : planet ? (embed ? 130_000 : 132_000) : 2500

const controls = new SurfaceControls(camera, renderer.domElement, world, {
  distance: initialDistance,
  minElevation: 0.05
})
const terrain = await WorldTerrain.create({
  world,
  camera,
  scene,
  createWorker: () => new TerrainWorker(),
  origin: controls.origin
})

// Sunlight placed ~94 deg from the camera meridian so ~60% of the globe shows sunlit continents,
// turquoise continental shelves, specular ocean glint and clouds, while ~40% transitions across a
// warm terminator into night-side city light constellations.
const sunState = { azimuth: Number.isFinite(urlSun) ? urlSun : -45, elevation: -5 }
const sunDir = new THREE.Vector3()
const updateSunDir = () => {
  const az = THREE.MathUtils.degToRad(sunState.azimuth)
  const el = THREE.MathUtils.degToRad(sunState.elevation)
  const ce = Math.cos(el)
  sunDir.set(ce * Math.sin(az), Math.sin(el), ce * Math.cos(az)).normalize()
}
updateSunDir()

const sun = new THREE.DirectionalLight('#fff5e6', 3.1)
sun.position.copy(sunDir)
scene.add(sun, new THREE.HemisphereLight('#a9cbff', '#2b241c', 0.55))
const skyDay = new THREE.Color('#9ec3e6'),
  space = new THREE.Color('#010207')
scene.background = space.clone()
scene.fog = new THREE.FogExp2(skyDay.getHex(), 0)

// Spherical planetary textures, global population night lights, weather clouds, and atmosphere.
let planetTex: PlanetTextures | null = null
let nightLightsTex: THREE.DataTexture | null = null
const weather = new Weather({ seed: world.options.seed, fronts: { coverage: -0.05 } }, world)
const atmosphere = new WeatherAtmosphere({
  weather,
  camera,
  height: planet ? 2200 : 12_000,
  stars: planet ? 0.85 : 0.4,
  aerialStrength: planet ? 0.45 : 0.6
})
scene.add(atmosphere.object)

const clouds = planet
  ? new WeatherClouds({
      weather,
      camera,
      altitude: 1650,
      coverage: -0.12,
      opacity: 0.84,
      mapWidth: 2048,
      mapHeight: 1024
    })
  : null
if (clouds) scene.add(clouds.object)

const buildPlanetSurfaceMaps = () => {
  if (!planet) return
  const oldPlanetTex = planetTex
  const oldNightTex = nightLightsTex

  const baked = bakePlanetMaps(world, { width: 2048, height: 1024 })
  planetTex = createPlanetTextures(baked)

  const pop = generatePlanetPopulation(world, { seed: world.options.seed })
  const nightPixels = renderPlanetNightLights(pop, { width: 2048, height: 1024 })
  nightLightsTex = createPlanetNightLightsTexture(nightPixels, 2048, 1024)

  terrain.setPlanetMaps({
    albedoMap: planetTex.albedoMap,
    surfaceMaskMap: planetTex.surfaceMaskMap,
    nightLightsMap: nightLightsTex,
    cloudMap: clouds?.cloudMap ?? null,
    nightLightsIntensity: 3.4,
    cloudShadowStrength: 0.78,
    cloudAltitude: clouds?.options.altitude ?? 1650
  })

  if (oldPlanetTex) {
    oldPlanetTex.albedoMap.dispose()
    oldPlanetTex.surfaceMaskMap.dispose()
  }
  oldNightTex?.dispose()
}

if (planet) buildPlanetSurfaceMaps()

// The sea, from the water package: it reads sea level and radius from the world every frame and follows
// the camera, so it works on the flat world and on the 60 km planet alike.
const prepass = new WaterPrepass({ camera, resolutionScale: 0.5 })
const ocean = await Ocean.create({
  camera,
  scene,
  renderer,
  world,
  sun,
  origin: controls.origin,
  skyColor: '#9ec3e6',
  horizonColor: '#dfeaf2',
  scatterColor: '#0b3247',
  prepass
})

const rivers = await Rivers.create({
  camera,
  scene,
  renderer,
  world,
  sun,
  origin: controls.origin,
  maxDistance: 3000,
  prepass
})

// Lakes come from drainage-basin hydrology on a patch around the focus.
const LAKE_REGION = 2048
const LAKE_CELL = 8
let lakes: Lakes | null = null
const lakePatch = { focus: null as number[] | null, version: -1, pending: false }

Object.assign(window, {
  world,
  terrain,
  controls,
  renderer,
  camera,
  scene,
  ocean,
  rivers,
  prepass,
  clouds,
  atmosphere,
  weather
})

// UI.
const hud = document.getElementById('hud')!
const mapCanvas = document.getElementById('map') as HTMLCanvasElement
const mapCtx = mapCanvas.getContext('2d')!
const modes: MapMode[] = [
  'biomes',
  'height',
  'temperature',
  'moisture',
  'continentalness',
  'erosion',
  'rivers',
  'ground'
]
const ui = {
  surface: planet ? 'sphere' : 'plane',
  map: 'biomes' as MapMode,
  mapSize: 40_000,
  fog: true,
  view: planet ? 'orbit' : 'aerial'
}
let mapDirty = true

let pending: ReturnType<typeof setTimeout> | undefined
const worldOptions = structuredClone(world.options) as Record<string, any>
const terrainOptions = structuredClone(terrain.options) as Record<string, any>
delete terrainOptions.origin

const findCoast = (): [number, number] => {
  const probe = createSample()
  let fallback: [number, number] = [originLat, originLon]
  let foundFallback = false
  for (let lat = 35; lat >= -35; lat -= 5) {
    for (let lon = -160; lon <= 160; lon += 5) {
      const f = world.frameAt(lat, lon)
      const len = Math.hypot(f.origin[0], f.origin[1], f.origin[2]) || 1
      const ndotl = (f.origin[0] * sunDir.x + f.origin[1] * sunDir.y + f.origin[2] * sunDir.z) / len
      world.sampleAt(f.origin[0], f.origin[1], f.origin[2], probe)
      if (probe.elevation > world.options.seaLevel + 1 && probe.elevation < 45 && probe.continentalness < 0.08) {
        if (ndotl > 0.55) return [lat, lon]
        if (!foundFallback) {
          fallback = [lat, lon]
          foundFallback = true
        }
      }
    }
  }
  return fallback
}

const jumpView = (name: string) => {
  if (!planet) {
    if (name === 'orbit' || name === 'aerial') controls.lookAt([0, 0, 0], 2500)
    else controls.lookAt([0, 0, 0], 350)
    return
  }
  switch (name) {
    case 'orbit':
      controls.lookAt(world.frameAt(16, -14).origin, 148_000)
      break
    case 'terminator':
      sunState.azimuth = -50
      sunState.elevation = -8
      updateSunDir()
      controls.lookAt(world.frameAt(14, -4).origin, 148_000)
      break
    case 'aerial': {
      const [cLat, cLon] = findCoast()
      controls.lookAt(world.frameAt(cLat, cLon).origin, 9000)
      break
    }
    case 'coast': {
      const [cLat, cLon] = findCoast()
      controls.lookAt(world.frameAt(cLat, cLon).origin, 450)
      break
    }
    case 'night':
      sunState.azimuth = 215
      updateSunDir()
      controls.lookAt(world.frameAt(18, -14).origin, 142_000)
      break
  }
}

if (urlView) jumpView(urlView)

const gui = createPanel([
  {
    name: 'threejs-biomes',
    classes: [
      {
        name: 'World',
        target: worldOptions,
        onChange: (path, value) => {
          clearTimeout(pending)
          pending = setTimeout(() => {
            world.set(patch(path, value) as WorldInput)
            clouds?.rebake(0)
            buildPlanetSurfaceMaps()
            mapDirty = true
          }, 180)
        },
        skip: ['biomes', 'modifiers', 'curve', 'colors', 'windDirection', 'surface', 'origin'],
        ranges: {
          radius: [5000, 6_371_000, 1000],
          seaLevel: [-200, 200, 1],
          threshold: [0, 1, 0.01],
          landBias: [-0.6, 0.6, 0.01],
          hadleyBelts: [0, 2, 0.05],
          chance: [0, 1, 0.01],
          warp: [0, 1, 0.01],
          sharpness: [0.5, 4, 0.1],
          blend: [0.05, 0.6, 0.01],
          maxBiomes: [1, 8, 1]
        }
      },
      {
        name: 'WorldTerrain',
        target: terrainOptions,
        onChange: (path, value) => terrain.set(patch(path, value)),
        ranges: {
          resolution: [9, 65, 8],
          lodFactor: [0.5, 6, 0.1],
          lodMargin: [0, 0.4, 0.01],
          minChunkSize: [0.25, 64, 0.25],
          viewDistance: [1000, 100_000, 500],
          buildBudget: [1, 30, 1],
          skirt: [0, 0.2, 0.005]
        },
        choices: { debug: ['none', 'biomes', 'lod', 'splat'] },
        skip: ['jobsPerWorker', 'keepAlive']
      },
      classOf('SurfaceControls', controls, controls.options, {
        ranges: { minDistance: [0.005, 10, 0.005], maxElevation: [0.1, 1.57, 0.01], minElevation: [0, 1, 0.01] }
      }),
      ...(clouds
        ? [classOf('WeatherClouds', clouds, clouds.options, { skip: ['surface', 'radius', 'mapWidth', 'mapHeight'] })]
        : []),
      classOf('WeatherAtmosphere', atmosphere, atmosphere.options, {
        skip: ['surface', 'radius', 'spaceColor'],
        ranges: {
          height: [1000, 30_000, 100],
          mieG: [0, 0.95, 0.01],
          stars: [0, 2, 0.05],
          aerialStrength: [0, 2, 0.05]
        }
      })
    ]
  }
])
const sandbox = gui.addFolder('sandbox')
sandbox
  .add(ui, 'surface', ['plane', 'sphere'])
  .name('surface (reloads)')
  .onChange((v: string) => {
    location.search = `?surface=${v === 'sphere' ? 'sphere' : 'plane'}`
  })
if (planet) sandbox.add(ui, 'view', ['orbit', 'terminator', 'aerial', 'coast', 'night']).onChange(jumpView)
sandbox.add(sunState, 'azimuth', 0, 360, 1).name('sun longitude').onChange(updateSunDir)
sandbox.add(sunState, 'elevation', -20, 60, 1).name('sun tilt').onChange(updateSunDir)
sandbox.add(ui, 'map', modes).onChange(() => (mapDirty = true))
sandbox.add(ui, 'mapSize', 2000, 200_000, 1000).onChange(() => (mapDirty = true))
sandbox.add(ui, 'fog')

addEventListener('keydown', (e) => {
  if (e.key === 'm') {
    ui.map = modes[(modes.indexOf(ui.map) + 1) % modes.length]
    mapDirty = true
    gui.controllersRecursive().forEach((c) => c.updateDisplay())
  }
})

function requestLakes(focus: readonly number[]) {
  lakePatch.pending = true
  lakePatch.focus = [focus[0], focus[1], focus[2]]
  setTimeout(() => {
    lakePatch.pending = false
    lakePatch.version = world.version
    const frame = planet ? frameAtFocus(focus) : world.frame
    const half = LAKE_REGION / 2
    const x = planet ? -half : focus[0] - half
    const z = planet ? -half : focus[2] - half
    const gravity = planet ? { radius: world.options.radius } : undefined
    const hydrology = computeHydrology(
      frame.height,
      { x, z, width: LAKE_REGION, depth: LAKE_REGION, cellSize: LAKE_CELL },
      { seaLevel: world.options.seaLevel, gravity }
    )
    if (lakes) lakes.setHydrology(hydrology, frame)
    else lakes = new Lakes({ hydrology, frame, camera, scene, sun, origin: controls.origin, prepass, rivers: false })
    Object.assign(window, { lakes })
  }, 50)
}

/** The local frame centred on a planet focus point (lat/lon of the focus's base point). */
function frameAtFocus(focus: readonly number[]): LocalFrame {
  const len = Math.hypot(focus[0], focus[1], focus[2]) || 1
  const deg = 180 / Math.PI
  return world.frameAt(Math.asin(focus[1] / len) * deg, Math.atan2(focus[0], focus[2]) * deg)
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

const sample = createSample()
let frames = 0,
  fps = 0,
  lastFps = performance.now()
let lastMapFocus = [Infinity, Infinity, Infinity]

const helpEl = document.getElementById('help')
const isWebGPU = Boolean((renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend)
if (embed) {
  gui.hide()
  hud.style.display = 'none'
  mapCanvas.style.display = 'none'
  if (helpEl) helpEl.style.display = 'none'
  controls.dispose()
}

let embedTime = 0
let weatherTime = 0
let lastTick = performance.now()
let readySent = false
let playing = true

const loop = () => {
  const now = performance.now()
  const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000))
  lastTick = now
  weatherTime += dt * 40
  if (embed) {
    embedTime += dt
    if (planet) {
      const lon = originLon + embedTime * 1.1
      const lat = originLat + Math.sin(embedTime * 0.08) * 6
      controls.lookAt(world.frameAt(lat, lon).origin, initialDistance)
    } else {
      const r = 1200
      const a = embedTime * 0.06
      controls.lookAt([Math.cos(a) * r, 0, Math.sin(a) * r], 2500)
    }
  }
  controls.update()
  terrain.setOrigin(controls.origin)
  ocean.setOrigin(controls.origin)
  rivers.setOrigin(controls.origin)
  lakes?.setOrigin(controls.origin)

  sun.position.copy(sunDir)
  clouds?.setOrigin(controls.origin).setSunDirection(sunDir).update(weatherTime)
  atmosphere.setOrigin(controls.origin).setSunDirection(sunDir).update()
  if (planet) {
    terrain.setPlanetFrame([-controls.origin[0], -controls.origin[1], -controls.origin[2]], world.options.radius, [
      sunDir.x,
      sunDir.y,
      sunDir.z
    ])
    if (clouds) terrain.uniforms.cloudOffset.value = clouds.driftOffset
  }

  // Smoothly crossfade live 3D Ocean into orbital bathymetric + specular planet maps above 10-20 km altitude,
  // avoiding sub-pixel horizon wave aliasing & far-distance prepass depth quantization flicker.
  const alt = controls.altitude
  const oceanOpacity = planet ? 1 - THREE.MathUtils.smoothstep(alt, 10_000, 20_000) : 1
  ocean.uniforms.opacity.value = oceanOpacity
  ocean.object.visible = oceanOpacity > 0.005
  rivers.object.visible = controls.distance < 8000

  if (!embed && controls.distance < LAKE_REGION * 1.5 && !lakePatch.pending) {
    const [fx, fy, fz] = controls.focus
    if (
      lakePatch.version !== world.version ||
      !lakePatch.focus ||
      Math.hypot(fx - lakePatch.focus[0], fy - lakePatch.focus[1], fz - lakePatch.focus[2]) > LAKE_REGION * 0.25
    )
      requestLakes(controls.focus)
  }

  const thin = THREE.MathUtils.smoothstep(Math.log10(alt + 1), 3.1, 4.1)
  const fog = scene.fog as THREE.FogExp2
  fog.color.copy(skyDay).lerp(space, thin)
  fog.density =
    ui.fog && (!planet || !atmosphere.options.enabled)
      ? (1 - thin) * Math.min(0.002, 2 / Math.max(500, controls.distance * 8))
      : 0

  if (oceanOpacity > 0.005 || controls.distance < 3500) prepass.update(renderer, scene)
  renderer.render(scene, camera)

  if (embed) {
    if (!readySent && terrain.stats.visible > 0) {
      readySent = true
      parent.postMessage('threejs-biomes:ready', '*')
    }
    return
  }

  // HUD.
  frames++
  if (now - lastFps > 500) {
    fps = (frames * 1000) / (now - lastFps)
    frames = 0
    lastFps = now
  }
  const f = controls.focus
  world.sampleAt(f[0], f[1], f[2], sample)
  const biome = world.options.biomes[sample.biomes[0]].name
  const s = terrain.stats
  const sea = ocean.waterAt(0, 0, 0)
  const fmt = (m: number) =>
    m < 1 ? `${(m * 100).toFixed(1)} cm` : m < 1000 ? `${m.toFixed(1)} m` : `${(m / 1000).toFixed(2)} km`
  hud.textContent = `${fps.toFixed(0)} fps · camera ${fmt(controls.distance)} from focus, ${fmt(alt)} above ground
${biome} · ${sample.temperature.toFixed(1)} °C · moisture ${sample.moisture.toFixed(2)} · elevation ${sample.elevation.toFixed(1)} m
chunks ${s.visible} drawn / ${s.cached} cached · ${s.building} building · ${s.queued} queued · depth ${s.deepest} · ${(s.triangles / 1e6).toFixed(2)} M tris
sea ${sea.depth >= 0 ? `${fmt(sea.depth)} deep` : `${fmt(-sea.depth)} above the waterline`} at the focus · camera ${fmt(ocean.stats.altitude)} above sea level
rivers ${rivers.stats.meshes}/${rivers.stats.tiles} tiles · ${lakes ? `${lakes.hydrology.lakes.length} lakes` : 'lakes…'}`

  const moved = Math.hypot(f[0] - lastMapFocus[0], f[1] - lastMapFocus[1], f[2] - lastMapFocus[2]) > ui.mapSize * 0.05
  if (mapDirty || moved) {
    mapDirty = false
    lastMapFocus = [...f]
    const deg = 180 / Math.PI
    const frame = planet
      ? world.frameAt(Math.asin(f[1] / Math.hypot(...f)) * deg, Math.atan2(f[0], f[2]) * deg)
      : world.frame
    const px = renderWorldMap(
      world,
      { mode: ui.map, center: planet ? [0, 0] : [f[0], f[2]], size: ui.mapSize, resolution: 128 },
      frame
    )
    const img = new ImageData(px, 128)
    createImageBitmap(img).then((bmp) => {
      mapCtx.imageSmoothingEnabled = false
      mapCtx.drawImage(bmp, 0, 0, 256, 256)
    })
  }
}

const syncRunning = () => {
  if (embed && !isWebGPU && !params.has('webgl')) {
    renderer.setAnimationLoop(null)
    return
  }
  if (playing && (!embed || !document.hidden)) {
    lastTick = performance.now()
    renderer.setAnimationLoop(loop)
  } else {
    renderer.setAnimationLoop(null)
  }
}

syncRunning()

if (embed) {
  addEventListener('message', (e) => {
    if (e.data === 'threejs-biomes:pause') {
      playing = false
      syncRunning()
    }
    if (e.data === 'threejs-biomes:play') {
      playing = true
      syncRunning()
    }
  })
  document.addEventListener('visibilitychange', syncRunning)
}
