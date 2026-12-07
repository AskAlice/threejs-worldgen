import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  SurfaceControls,
  World,
  WorldTerrain,
  bakePlanetMaps,
  createPlanetTextures,
  createSample,
  earthLike,
  type LocalFrame,
  type PlanetTextures
} from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
import { Sky } from 'threejs-sky'
import { Weather, WeatherAtmosphere, WeatherClouds } from 'threejs-weathering'
import {
  DEFAULT_LAKES,
  DEFAULT_OCEAN,
  DEFAULT_RIVERS,
  Lakes,
  Ocean,
  Rivers,
  WaterPrepass,
  computeHydrology,
  riverModifiers,
  waterAt
} from 'threejs-water'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { DEMO_GLOBE_RADIUS } from '../../shared/globe'
import { applyCleanChromeFromSearch, installDemoShot } from '../../shared/demo-shot'
import { panels } from './water.panel'

type PresetName = 'calm' | 'breeze' | 'storm'

// Sandbox for threejs-water: spherical earthLike globe (default, zoomed on a coastal river mouth with
// WeatherAtmosphere + WeatherClouds + baked planet bathymetry) or `?surface=plane` (flat coastal mouth).
const params = new URLSearchParams(location.search)
applyCleanChromeFromSearch()
const planet = params.get('surface') !== 'plane'
const urlView = params.get('view')
const urlPreset = params.get('preset')
const hud = document.getElementById('hud') as HTMLElement
if (planet) document.body.style.background = '#010207'

const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
const webgpu = !params.has('webgl') && gpu !== undefined && (await gpu.requestAdapter()) !== null
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false,
  reversedDepthBuffer: planet && webgpu,
  logarithmicDepthBuffer: planet && !webgpu,
  forceWebGL: params.has('webgl') || !webgpu
})
renderer.toneMapping = THREE.AgXToneMapping
renderer.toneMappingExposure = planet ? 1.0 : 0.9
document.body.appendChild(renderer.domElement)
await renderer.init()
// Size after init, so the first presented frame is already at the final resolution.
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(planet ? 52 : 55, innerWidth / innerHeight, 0.1, planet ? 3e6 : 60_000)

const originLat = 12
const originLon = -125
const world = new World(
  planet
    ? earthLike({ seed: 7, radius: DEMO_GLOBE_RADIUS, origin: [originLat, originLon] })
    : {
        seed: 1,
        ground: {
          colors: {
            grass: '#3d7328',
            dryGrass: '#687f35',
            dirt: '#5c4d35',
            sand: '#d8c593',
            rock: '#6c6a64',
            snow: '#f2f5f8',
            mud: '#3f3829'
          }
        }
      }
)
const frame: LocalFrame = world.frame
const center: [number, number] = planet ? [0, 0] : [-10400, 6200]
const h0 = Math.max(0, frame.height(center[0], center[1]))
const flatOrigin = frame.toWorld(center[0], h0, center[1])

const up = new THREE.Vector3(...frame.up)
const east = new THREE.Vector3(...frame.east)
const south = new THREE.Vector3(...frame.north).negate()
const local = (x: number, y: number, z: number) =>
  east.clone().multiplyScalar(x).addScaledVector(up, y).addScaledVector(south, z)

let seaAngle = 0
let lowest = Infinity
for (let a = 0; a < 16; a++) {
  const t = (a / 16) * Math.PI * 2
  const h = frame.height(center[0] + Math.cos(t) * 600, center[1] + Math.sin(t) * 600)
  if (h < lowest) {
    lowest = h
    seaAngle = t
  }
}

let orbitControls: OrbitControls | null = null
let surfaceControls: SurfaceControls | null = null
const sunDir = new THREE.Vector3(-0.704, -0.087, 0.704).normalize()
if (planet) {
  const sunAnchor = world.frameAt(12, -165).origin
  sunDir.set(sunAnchor[0], sunAnchor[1], sunAnchor[2]).normalize()
}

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

if (planet) {
  const startOrbit = urlView === 'orbit'
  surfaceControls = new SurfaceControls(camera, renderer.domElement, world, {
    distance: startOrbit ? 264_000 : 260,
    minElevation: 0.05
  })
  if (!startOrbit) {
    const [cLat, cLon] = findCoast()
    surfaceControls.lookAt(world.frameAt(cLat, cLon).origin, 260)
  }
  surfaceControls.update()
} else {
  const back = [-Math.cos(seaAngle) * 130, -Math.sin(seaAngle) * 130]
  camera.up.copy(up)
  camera.position.copy(local(back[0], frame.height(center[0] + back[0], center[1] + back[1]) - h0 + 28, back[1]))
  orbitControls = new OrbitControls(camera, renderer.domElement)
  orbitControls.target.copy(local(Math.cos(seaAngle) * 55, 1.5, Math.sin(seaAngle) * 55))
  orbitControls.enableDamping = true
  orbitControls.maxDistance = 20_000
}

const currentOrigin = (): [number, number, number] =>
  surfaceControls ? [surfaceControls.origin[0], surfaceControls.origin[1], surfaceControls.origin[2]] : flatOrigin

hud.textContent = 'building terrain and sky…'
const terrain = await WorldTerrain.create({
  world,
  camera,
  scene,
  createWorker: () => new TerrainWorker(),
  origin: currentOrigin(),
  rootSize: planet ? 4096 : 2048,
  viewDistance: planet ? 60_000 : 6_000,
  lodFactor: planet ? 2.5 : 3.2,
  minChunkSize: planet ? 1 : 8,
  skirt: 0.05,
  jobsPerWorker: 4,
  buildBudget: 16,
  material: { detail: 2.2, detailScale: 2.2, detailDistance: 450, bump: 2.2, saturation: 1.25, brightness: 1.0 }
})

let sky: Sky | null = null
let sun: THREE.DirectionalLight
let hemi: THREE.HemisphereLight
let weather: Weather | null = null
let atmosphere: WeatherAtmosphere | null = null
let clouds: WeatherClouds | null = null
let planetTex: PlanetTextures | null = null

const skyDay = new THREE.Color('#9ec3e6')
const spaceColor = new THREE.Color('#010207')

if (planet) {
  scene.background = spaceColor.clone()
  scene.fog = new THREE.FogExp2(skyDay.getHex(), 0)
  sun = new THREE.DirectionalLight('#fff5e6', 3.1)
  sun.position.copy(sunDir)
  hemi = new THREE.HemisphereLight('#a9cbff', '#2b241c', 0.22)
  scene.add(sun, hemi)

  weather = new Weather({ seed: world.options.seed, fronts: { coverage: -0.18 } }, world)
  atmosphere = new WeatherAtmosphere({ weather, camera, height: 4400, stars: 0.85, aerialStrength: 0.45 })
  clouds = new WeatherClouds({
    weather,
    camera,
    altitude: 2200,
    coverage: -0.08,
    opacity: 0.78,
    mapWidth: 2048,
    mapHeight: 1024
  })
  scene.add(atmosphere.object, clouds.object)

  const baked = bakePlanetMaps(world, { width: 2048, height: 1024 })
  planetTex = createPlanetTextures(baked)
  terrain.setPlanetMaps({
    albedoMap: planetTex.albedoMap,
    surfaceMaskMap: planetTex.surfaceMaskMap,
    cloudMap: clouds.cloudMap,
    cloudShadowStrength: 0.78,
    cloudAltitude: clouds.options.altitude
  })
} else {
  sky = await Sky.create({
    renderer,
    scene,
    camera,
    world,
    clock: { date: '2026-07-20T10:30:00Z', paused: true },
    observer: { latitude: 44, longitude: 0 },
    lighting: {
      environment: true,
      environmentIntensity: 0.55,
      environmentFacesPerFrame: 1,
      fog: true,
      fogDensity: 1 / 6500,
      autoExposure: false
    },
    clouds: { enabled: false }
  })
  sky.setTimeOfDay(10.5)
  if (orbitControls) sky.follow(orbitControls.target)
  sky.update(0)
  sun = sky.sun
  hemi = new THREE.HemisphereLight('#bfd8ff', '#544a3a', 0.42)
  scene.add(hemi)

  weather = new Weather({ seed: world.options.seed, fronts: { coverage: -0.22 }, wind: { speed: 8 } }, world)
  clouds = new WeatherClouds({
    weather,
    camera,
    altitude: 1450,
    coverage: 0.18,
    opacity: 0.88,
    mapWidth: 512,
    mapHeight: 256
  })
  scene.add(clouds.object)
}

// Scene readback for the water: depth, view-space normals and colour in one frame.
let activeEnv: THREE.Texture | null = !planet ? (scene.environment ?? null) : null
const prepass = new WaterPrepass({ camera, resolutionScale: 0.5 })
const ocean = await Ocean.create({
  camera,
  scene,
  renderer,
  world,
  sun,
  origin: currentOrigin(),
  environment: activeEnv,
  prepass,
  waves: planet ? undefined : { amplitude: 0.16, wavelength: [0.6, 26], choppiness: 0.55 }
})
const rivers = await Rivers.create({
  camera,
  scene,
  renderer,
  world,
  sun,
  origin: currentOrigin(),
  environment: activeEnv,
  maxDistance: planet ? 3000 : 1200,
  surfaceOffset: planet ? 0 : 0.14,
  prepass
})
rivers.update(0, 2000)
let lakes: Lakes | null = null
let activeLakeLevel: number | null = null

// A boat moored at the waterline: a hard edge for the water's screen-space reflection to mirror.
const boat = new THREE.Group()
boat.name = 'Boat'
const hullMat = new THREE.MeshStandardNodeMaterial({ color: '#9c3622', roughness: 0.55 })
const trimMat = new THREE.MeshStandardNodeMaterial({ color: '#d8cfb8', roughness: 0.65 })
const hull = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.15, 1.8), hullMat)
const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.75, 1.25), trimMat)
cabin.position.set(-0.45, 0.85, 0)
const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 5.2, 8), trimMat)
mast.position.set(0.3, 2.9, 0)
const sailGeo = new THREE.BufferGeometry()
sailGeo.setAttribute(
  'position',
  new THREE.Float32BufferAttribute(
    [0.32, 1.05, 0, -2.1, 1.05, 0.35, 0.32, 5.2, 0, 0.35, 1.15, 0, 2.2, 1.05, -0.25, 0.35, 4.9, 0],
    3
  )
)
sailGeo.computeVertexNormals()
const sail = new THREE.Mesh(
  sailGeo,
  new THREE.MeshStandardNodeMaterial({ color: '#f3ede0', roughness: 0.85, side: THREE.DoubleSide })
)
boat.add(hull, cabin, mast, sail)

const boatSurfaceY = () => {
  const oY = ocean.waterAt(boat.position.x, boat.position.y, boat.position.z).surface[1]
  const bx = center[0] + boat.position.dot(east)
  const bz = center[1] + boat.position.dot(south)
  const rw = waterAt(frame, bx, bz)
  const rY = rw.kind === 'river' && Number.isFinite(rw.level) ? rw.level - h0 : -Infinity
  const gY = frame.height(bx, bz) - h0
  return Math.max(oY, rY, gY, activeLakeLevel ?? -Infinity)
}

const boatWorldPos = new THREE.Vector3()
if (planet) {
  const [cLat, cLon] = findCoast()
  const cf = world.frameAt(cLat, cLon)
  const bUp = new THREE.Vector3(...cf.up)
  const bEast = new THREE.Vector3(...cf.east)
  const bSouth = new THREE.Vector3(...cf.north).negate()
  let bestAngle = 0
  let bestH = Infinity
  for (let a = 0; a < 16; a++) {
    const t = (a / 16) * Math.PI * 2
    const h = cf.height(Math.cos(t) * 60, Math.sin(t) * 60)
    if (h < bestH) {
      bestH = h
      bestAngle = t
    }
  }
  boatWorldPos
    .set(...cf.origin)
    .addScaledVector(bEast, Math.cos(bestAngle) * 50)
    .addScaledVector(bSouth, Math.sin(bestAngle) * 50)
    .addScaledVector(bUp, world.options.seaLevel + 0.35)
  boat.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), bUp)
} else {
  const mooring = local(
    Math.cos(seaAngle) * 46 + Math.cos(seaAngle + Math.PI / 2) * 10,
    0,
    Math.sin(seaAngle) * 46 + Math.sin(seaAngle + Math.PI / 2) * 10
  )
  boat.position.set(mooring.x, 0, mooring.z)
  boat.position.y = boatSurfaceY() + 0.35
  boat.rotation.y = -seaAngle + 0.85
}
scene.add(boat)

const initialPreset: PresetName =
  urlPreset === 'storm' || urlPreset === 'calm' || urlPreset === 'breeze' ? urlPreset : 'breeze'
const ui = {
  preset: initialPreset,
  view: urlView === 'orbit' ? 'orbit' : 'coast',
  prepass: true,
  measure: false
}
let baseFogDensity = 1 / 6500
let stormFogBoost = 1

const spec = panels['threejs-water']
const lakeOptions = structuredClone(DEFAULT_LAKES)
lakeOptions.detail = 0.2

function applyPreset(name: PresetName) {
  ui.preset = name
  if (name === 'calm') {
    renderer.toneMappingExposure = planet ? 1.0 : 0.9
    baseFogDensity = 1 / 8500
    stormFogBoost = 1
    ocean.set({
      waves: { amplitude: 0.25, wavelength: [0.6, 36], choppiness: 0.5, spread: 0.48, speed: 0.9 },
      whitecaps: 0.05,
      roughness: 0.04,
      detail: 0.18,
      detailSpeed: 0.3,
      scatterColor: DEFAULT_OCEAN.scatterColor,
      skyColor: DEFAULT_OCEAN.skyColor,
      horizonColor: DEFAULT_OCEAN.horizonColor,
      environmentIntensity: 1,
      specular: 1.1
    })
    rivers.set({
      detail: 0.35,
      detailSpeed: 0.35,
      roughness: 0.05,
      specular: 1.1
    })
    Object.assign(lakeOptions.waves, { amplitude: 0.02, choppiness: 0.3, speed: 0.85 })
    lakeOptions.whitecaps = 0
    lakeOptions.roughness = 0.04
    lakeOptions.detail = 0.22
    lakeOptions.specular = 1.1
    lakes?.set({ ...structuredClone(lakeOptions), origin: currentOrigin(), sun, environment: activeEnv })
    if (planet && weather && clouds && atmosphere) {
      weather.set({ fronts: { coverage: -0.35 }, storms: { chance: 0.1 }, wind: { speed: 4 } })
      clouds.set({
        coverage: -0.24,
        opacity: 0.8,
        tint: '#fffdf8',
        undersideTint: '#485b74',
        stormTint: '#253145',
        silverLining: 0.55
      })
      clouds.rebake(0)
      atmosphere.set({ mie: 0.9, sunIntensity: 19 })
      sun.intensity = 3.2
      sun.color.set('#fff5e6')
      hemi.color.set('#a9cbff')
      hemi.groundColor.set('#2b241c')
      hemi.intensity = 0.22
    } else if (sky) {
      sky.set({
        atmosphere: { mie: 3.2e-6, rayleigh: [5.802e-6, 13.558e-6, 33.1e-6], sunIntensity: 21 },
        clouds: { enabled: false },
        lighting: { sunIntensity: 3.4, environmentIntensity: 0.6, fogDensity: baseFogDensity, fogBrightness: 1 }
      })
      sky.dayNight.refreshEnvironment()
      hemi.color.set('#bfd8ff')
      hemi.groundColor.set('#544a3a')
      hemi.intensity = 0.45
      weather?.set({ fronts: { coverage: -0.35 }, storms: { chance: 0.1 }, wind: { speed: 4 } })
      clouds?.set({
        coverage: 0.02,
        opacity: 0.78,
        tint: '#fffdf8',
        undersideTint: '#485b74',
        stormTint: '#253145',
        silverLining: 0.55
      })
    }
  } else if (name === 'storm') {
    renderer.toneMappingExposure = 0.82
    baseFogDensity = 1 / 1800
    stormFogBoost = 2.4
    ocean.set({
      waves: { amplitude: 1.45, wavelength: [0.8, 65], choppiness: 0.92, spread: 0.72, speed: 1.35 },
      whitecaps: 0.88,
      roughness: 0.14,
      detail: 0.55,
      detailSpeed: 0.95,
      foam: 1.0,
      scatterColor: '#071d2a',
      skyColor: '#36414f',
      horizonColor: '#5c6876',
      environmentIntensity: 0.85,
      specular: 0.45
    })
    rivers.set({
      detail: 0.75,
      detailSpeed: 0.85,
      roughness: 0.16,
      foam: 1.0,
      skyColor: '#36414f',
      horizonColor: '#5c6876',
      specular: 0.45
    })
    Object.assign(lakeOptions.waves, { amplitude: 0.12, choppiness: 0.72, speed: 1.3 })
    lakeOptions.whitecaps = 0.45
    lakeOptions.roughness = 0.14
    lakeOptions.detail = 0.5
    lakeOptions.skyColor = '#36414f'
    lakeOptions.horizonColor = '#5c6876'
    lakeOptions.specular = 0.45
    lakes?.set({ ...structuredClone(lakeOptions), origin: currentOrigin(), sun, environment: activeEnv })
    if (planet && weather && clouds && atmosphere) {
      weather.set({ fronts: { coverage: 0.85 }, storms: { chance: 1 }, wind: { speed: 24, gustiness: 0.8 } })
      clouds.set({
        coverage: 0.38,
        opacity: 0.96,
        tint: '#5f6978',
        undersideTint: '#1f2836',
        stormTint: '#121822',
        silverLining: 0.18
      })
      clouds.rebake(0)
      atmosphere.set({ mie: 2.3, sunIntensity: 7.5 })
      sun.intensity = 0.55
      sun.color.set('#b7c3d4')
      hemi.color.set('#6a7a8c')
      hemi.groundColor.set('#20262f')
      hemi.intensity = 0.38
    } else if (sky) {
      sky.set({
        atmosphere: { mie: 1.2e-5, rayleigh: [5.0e-6, 10.5e-6, 22.0e-6], sunIntensity: 6.5 },
        clouds: { enabled: false },
        lighting: { sunIntensity: 0.5, environmentIntensity: 0.4, fogDensity: baseFogDensity, fogBrightness: 0.45 }
      })
      sky.dayNight.refreshEnvironment()
      hemi.color.set('#6a7a8c')
      hemi.groundColor.set('#242930')
      hemi.intensity = 0.38
      weather?.set({ fronts: { coverage: 0.85 }, storms: { chance: 1 }, wind: { speed: 24, gustiness: 0.8 } })
      clouds?.set({
        coverage: 0.55,
        opacity: 0.96,
        tint: '#5f6978',
        undersideTint: '#1f2836',
        stormTint: '#121822',
        silverLining: 0.18
      })
    }
  } else {
    renderer.toneMappingExposure = planet ? 1.0 : 0.9
    baseFogDensity = 1 / 6500
    stormFogBoost = 1
    ocean.set({
      waves: planet
        ? structuredClone(DEFAULT_OCEAN.waves)
        : { ...structuredClone(DEFAULT_OCEAN.waves), amplitude: 0.16, wavelength: [0.6, 26], choppiness: 0.55 },
      whitecaps: DEFAULT_OCEAN.whitecaps,
      roughness: DEFAULT_OCEAN.roughness,
      detail: DEFAULT_OCEAN.detail,
      detailSpeed: DEFAULT_OCEAN.detailSpeed,
      foam: DEFAULT_OCEAN.foam,
      scatterColor: DEFAULT_OCEAN.scatterColor,
      skyColor: DEFAULT_OCEAN.skyColor,
      horizonColor: DEFAULT_OCEAN.horizonColor,
      environmentIntensity: DEFAULT_OCEAN.environmentIntensity,
      specular: DEFAULT_OCEAN.specular
    })
    rivers.set({
      detail: DEFAULT_RIVERS.detail,
      detailSpeed: DEFAULT_RIVERS.detailSpeed,
      roughness: DEFAULT_RIVERS.roughness,
      foam: DEFAULT_RIVERS.foam,
      skyColor: DEFAULT_RIVERS.skyColor,
      horizonColor: DEFAULT_RIVERS.horizonColor,
      specular: DEFAULT_RIVERS.specular
    })
    Object.assign(lakeOptions.waves, structuredClone(DEFAULT_LAKES.waves))
    lakeOptions.whitecaps = DEFAULT_LAKES.whitecaps
    lakeOptions.roughness = DEFAULT_LAKES.roughness
    lakeOptions.detail = 0.2
    lakeOptions.skyColor = DEFAULT_LAKES.skyColor
    lakeOptions.horizonColor = DEFAULT_LAKES.horizonColor
    lakeOptions.specular = DEFAULT_LAKES.specular
    lakes?.set({ ...structuredClone(lakeOptions), origin: currentOrigin(), sun, environment: activeEnv })
    if (planet && weather && clouds && atmosphere) {
      weather.set({ fronts: { coverage: -0.18 }, storms: { chance: 0.35 }, wind: { speed: 9, gustiness: 0.35 } })
      clouds.set({
        coverage: -0.22,
        opacity: 0.72,
        tint: '#fffdf8',
        undersideTint: '#485b74',
        stormTint: '#253145',
        silverLining: 0.55
      })
      clouds.rebake(0)
      atmosphere.set({ mie: 1, sunIntensity: 18 })
      sun.intensity = 3.1
      sun.color.set('#fff5e6')
      hemi.color.set('#a9cbff')
      hemi.groundColor.set('#2b241c')
      hemi.intensity = 0.22
    } else if (sky) {
      sky.set({
        atmosphere: { mie: 3.996e-6, rayleigh: [5.802e-6, 13.558e-6, 33.1e-6], sunIntensity: 20 },
        clouds: { enabled: false },
        lighting: { sunIntensity: 3.2, environmentIntensity: 0.55, fogDensity: baseFogDensity, fogBrightness: 1 }
      })
      sky.dayNight.refreshEnvironment()
      hemi.color.set('#bfd8ff')
      hemi.groundColor.set('#544a3a')
      hemi.intensity = 0.42
      weather?.set({ fronts: { coverage: -0.22 }, storms: { chance: 0.35 }, wind: { speed: 8 } })
      clouds?.set({
        coverage: 0.18,
        opacity: 0.88,
        tint: '#fffdf8',
        undersideTint: '#485b74',
        stormTint: '#253145',
        silverLining: 0.55
      })
    }
  }
  for (const c of gui.controllersRecursive()) c.updateDisplay()
}

// Panel: every JSON setting of the ocean, the rivers and the lakes on the shared panel (search, per-class
// reset, share-by-URL).
const gui = createPanel([
  {
    name: 'threejs-water',
    classes: [
      classOf('Ocean', ocean, structuredClone(DEFAULT_OCEAN), specOptions(spec.Ocean)),
      classOf('Rivers', rivers, structuredClone(DEFAULT_RIVERS), specOptions(spec.Rivers)),
      // The lakes have no instance until hydrology runs, so their target is the input the next `Lakes`
      // is built with; once it exists, each edit re-applies the whole target (keeping the demo's origin).
      {
        name: 'Lakes',
        target: lakeOptions,
        onChange: () =>
          lakes?.set({ ...structuredClone(lakeOptions), origin: currentOrigin(), sun, environment: activeEnv }),
        ...specOptions(spec.Lakes)
      }
    ]
  }
])
const sandbox = gui.addFolder('sandbox')
sandbox.add(ui, 'preset', ['calm', 'breeze', 'storm']).name('weather preset').onChange(applyPreset)
if (planet && surfaceControls) {
  sandbox
    .add(ui, 'view', ['orbit', 'coast'])
    .name('camera view')
    .onChange((v: string) => {
      if (!surfaceControls) return
      if (v === 'coast') {
        const [cLat, cLon] = findCoast()
        surfaceControls.lookAt(world.frameAt(cLat, cLon).origin, 260)
      } else {
        surfaceControls.lookAt(world.frameAt(originLat, originLon).origin, 264_000)
      }
    })
}
sandbox
  .add(ui, 'prepass')
  .name('depth/normal prepass')
  .onChange((on: boolean) => {
    ocean.setPrepass(on ? prepass : null)
    rivers.setPrepass(on ? prepass : null)
    lakes?.setPrepass(on ? prepass : null)
  })
sandbox
  .add(ui, 'measure')
  .name('measure prepass cost')
  .onChange(() => {
    cost.with = cost.without = cost.nWith = cost.nWithout = 0
    cost.frame = 0
    cost.run = true
  })
if (!planet) sandbox.add({ hydrology: runHydrology }, 'hydrology').name('bounded hydrology (carve rivers, lakes)')

if (initialPreset !== 'breeze') applyPreset(initialPreset)

Object.assign(window, {
  world,
  terrain,
  ocean,
  rivers,
  scene,
  camera,
  renderer,
  controls: surfaceControls ?? orbitControls,
  prepass,
  boat,
  sky,
  weather,
  clouds,
  atmosphere,
  setPreset: applyPreset,
  runHydrology: planet ? undefined : runHydrology
})
installDemoShot({
  camera,
  controls: surfaceControls ?? orbitControls,
  scene,
  renderer,
  extras: { setPreset: applyPreset, runHydrology: planet ? undefined : runHydrology }
})

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

let lastFrame = 0
let frameMs = 0
let prepassMs = 0
let weatherTime = 0
const average = (current: number, next: number) => (current ? current * 0.95 + next * 0.05 : next)
const cost = { block: 60, frame: 0, run: true, with: 0, without: 0, nWith: 0, nWithout: 0 }

renderer.setAnimationLoop(() => {
  const frameStart = performance.now()
  let dt = 0
  if (lastFrame) {
    dt = frameStart - lastFrame
    if (dt < 10_000) frameMs = average(frameMs, dt)
  }
  lastFrame = frameStart
  weatherTime += Math.min(0.1, dt / 1000) * 35

  cost.frame++
  if (cost.frame % cost.block === 0) cost.run = !cost.run

  if (surfaceControls) {
    surfaceControls.update()
  } else {
    orbitControls?.update()
  }

  const origin = currentOrigin()
  terrain.setOrigin(origin)
  ocean.setOrigin(origin)
  rivers.setOrigin(origin)
  lakes?.setOrigin(origin)

  let oceanOpacity = 1
  if (planet) {
    clouds?.setOrigin(origin).setSunDirection(sunDir).update(weatherTime)
    atmosphere?.setOrigin(origin).setSunDirection(sunDir).update()
    terrain.setPlanetFrame([-origin[0], -origin[1], -origin[2]], world.options.radius, [sunDir.x, sunDir.y, sunDir.z])
    if (clouds) terrain.uniforms.cloudOffset.value = clouds.driftOffset

    const alt = surfaceControls ? surfaceControls.altitude : ocean.stats.altitude
    oceanOpacity = 1 - THREE.MathUtils.smoothstep(alt, 10_000, 20_000)
    ocean.uniforms.opacity.value = oceanOpacity
    ocean.object.visible = oceanOpacity > 0.005
    rivers.object.visible = (surfaceControls?.distance ?? 0) < 8000

    boat.position.set(boatWorldPos.x - origin[0], boatWorldPos.y - origin[1], boatWorldPos.z - origin[2])
    boat.visible = (surfaceControls?.distance ?? 0) < 4000

    const thin = THREE.MathUtils.smoothstep(Math.log10(Math.max(0, alt) + 1), 3.1, 4.1)
    const fog = scene.fog as THREE.FogExp2
    fog.color.copy(skyDay).lerp(spaceColor, thin)
    fog.density =
      !atmosphere?.options.enabled && surfaceControls
        ? (1 - thin) * Math.min(0.002, (2 * stormFogBoost) / Math.max(500, surfaceControls.distance * 8))
        : 0
  } else if (sky) {
    sky.update(Math.min(0.1, dt / 1000))
    clouds?.setOrigin(origin).setSunDirection(sky.state.sunDirection).update(weatherTime)
    if (scene.environment && scene.environment !== activeEnv) {
      activeEnv = scene.environment
      ocean.set({ environment: activeEnv })
      rivers.set({ environment: activeEnv })
      lakes?.set({ environment: activeEnv })
    }
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.density = Math.min(baseFogDensity, stormFogBoost / (3000 + Math.max(0, ocean.stats.altitude) * 15))
    }
    boat.position.y = boatSurfaceY() + 0.35
  }

  const runPass =
    !!ui.prepass &&
    (!ui.measure || cost.run) &&
    (!planet || oceanOpacity > 0.005 || (surfaceControls?.distance ?? 0) < 3500)
  const beforePrepass = performance.now()
  if (runPass) prepass.update(renderer, scene)
  prepassMs = average(prepassMs, performance.now() - beforePrepass)
  renderer.render(scene, camera)

  if (ui.prepass && ui.measure && dt) {
    if (cost.run) {
      cost.with += dt
      cost.nWith++
    } else {
      cost.without += dt
      cost.nWithout++
    }
  }
  const withMs = cost.nWith ? cost.with / cost.nWith : 0
  const withoutMs = cost.nWithout ? cost.without / cost.nWithout : 0
  const share = cost.nWith && cost.nWithout ? (cost.with / cost.nWith / (cost.without / cost.nWithout) - 1) * 100 : 0
  const o = ocean.stats
  const r = rivers.stats
  const target = surfaceControls ? new THREE.Vector3(0, 0, 0) : (orbitControls?.target ?? new THREE.Vector3())
  const sea = ocean.waterAt(target.x, target.y, target.z)
  const w = (() => {
    if (!planet || !surfaceControls) return waterAt(frame, center[0] + target.dot(east), center[1] + target.dot(south))
    const f = surfaceControls.focus
    const len = Math.hypot(f[0], f[1], f[2]) || 1
    const deg = 180 / Math.PI
    return waterAt(world.frameAt(Math.asin(f[1] / len) * deg, Math.atan2(f[0], f[2]) * deg), 0, 0)
  })()
  hud.textContent = [
    `altitude ${o.altitude.toFixed(1)} m · rings ${o.innerRadius.toPrecision(2)} m → ${(o.extent / 1000).toFixed(1)} km · ${o.vertices} vertices · ${ui.preset}`,
    `rivers: ${r.meshes}/${r.tiles} tiles with water, ${r.triangles} triangles, ${r.pending} pending · terrain ${terrain.stats.visible} chunks`,
    `orbit target: ${sea.depth.toFixed(2)} m below the waves · ${w.kind}${w.kind === 'river' ? ` flowing ${Math.hypot(w.flowX, w.flowZ).toFixed(2)} m/s` : ''}`,
    lakes ? `hydrology: ${lakes.hydrology.lakes.length} lakes, ${lakes.hydrology.rivers.length} rivers` : '',
    ui.prepass
      ? `prepass ${prepassMs.toFixed(2)} ms CPU · frame ${frameMs.toFixed(1)} ms${ui.measure ? ` · pass ${withMs.toFixed(1)} / ${withoutMs.toFixed(1)} ms without (${share >= 0 ? '+' : ''}${share.toFixed(1)}%)` : ''}`
      : `prepass off · frame ${frameMs.toFixed(1)} ms`
  ].join('\n')
})

/** Turns the noise rivers off, runs drainage on the patch, carves the rivers/lakes and shows the lakes. */
function runHydrology() {
  hud.textContent = 'running hydrology…'
  setTimeout(() => {
    world.set({ rivers: { enabled: false } })
    const region = { x: center[0] - 700, z: center[1] - 700, width: 1400, depth: 1400, cellSize: 6 }
    const hydrology = computeHydrology(world.height, region, {
      seaLevel: world.options.seaLevel,
      riverArea: 550_000,
      minWidth: 16,
      widthFactor: 18,
      minDepth: 2.0,
      fill: 0.92,
      bankFalloff: 1.8,
      minLakeArea: 1200
    })
    world.addModifier(...riverModifiers(hydrology, frame))
    lakes?.dispose()
    lakes = new Lakes({
      ...structuredClone(lakeOptions),
      hydrology,
      frame,
      camera,
      scene,
      sun,
      origin: currentOrigin(),
      environment: activeEnv,
      prepass: ui.prepass ? prepass : null
    })
    activeLakeLevel = null
    if (hydrology.lakes.length > 0) {
      const bx0 = center[0] + boat.position.dot(east)
      const bz0 = center[1] + boat.position.dot(south)
      const cs = hydrology.grid.cellSize
      let bestLake = hydrology.lakes[0]
      let bestDist = Infinity
      for (const l of hydrology.lakes) {
        const [c0, r0, bw, bh] = l.bounds
        const mx = hydrology.grid.x0 + (c0 + bw * 0.5) * cs
        const mz = hydrology.grid.z0 + (r0 + bh * 0.5) * cs
        const d = Math.hypot(mx - bx0, mz - bz0)
        if (d < bestDist) {
          bestDist = d
          bestLake = l
        }
      }
      const [c0, r0, bw, bh] = bestLake.bounds
      const shoreDist = new Int32Array(bw * bh).fill(9999)
      const bfs: number[] = []
      for (let r = 0; r < bh; r++) {
        for (let c = 0; c < bw; c++) {
          const idx = r * bw + c
          if (!bestLake.mask[idx]) {
            shoreDist[idx] = 0
            bfs.push(c, r)
          } else if (r === 0 || c === 0 || r === bh - 1 || c === bw - 1) {
            shoreDist[idx] = 1
            bfs.push(c, r)
          }
        }
      }
      for (let head = 0; head < bfs.length; head += 2) {
        const c = bfs[head]
        const r = bfs[head + 1]
        const nextDist = shoreDist[r * bw + c] + 1
        for (const [dc, dr] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1]
        ]) {
          const nc = c + dc
          const nr = r + dr
          if (
            nc >= 0 &&
            nr >= 0 &&
            nc < bw &&
            nr < bh &&
            bestLake.mask[nr * bw + nc] &&
            nextDist < shoreDist[nr * bw + nc]
          ) {
            shoreDist[nr * bw + nc] = nextDist
            bfs.push(nc, nr)
          }
        }
      }
      camera.updateMatrixWorld()
      const projVec = new THREE.Vector3()
      let bestX = bx0
      let bestZ = bz0
      let bestScore = -Infinity
      for (let r = 0; r < bh; r++) {
        for (let c = 0; c < bw; c++) {
          const sd = shoreDist[r * bw + c]
          if (sd <= 0 || !bestLake.mask[r * bw + c]) continue
          const lx = hydrology.grid.x0 + (c0 + c) * cs
          const lz = hydrology.grid.z0 + (r0 + r) * cs
          const pLocal = local(lx - center[0], bestLake.level - h0, lz - center[1])
          projVec.copy(pLocal).project(camera)
          const sx = (projVec.x + 1) * 0.5
          const sy = (1 - projVec.y) * 0.5
          const inView = projVec.z < 1 && sx >= 0.15 && sx <= 0.85 && sy >= 0.35 && sy <= 0.7
          const depth = bestLake.level - frame.height(lx, lz)
          const score = (inView ? 1000 : 0) + sd * 10 + depth
          if (score > bestScore) {
            bestScore = score
            bestX = lx
            bestZ = lz
          }
        }
      }
      const pos = local(bestX - center[0], 0, bestZ - center[1])
      activeLakeLevel = bestLake.level - h0
      boat.position.set(pos.x, activeLakeLevel + 0.35, pos.z)
    }
    Object.assign(window, { lakes })
  }, 30)
}
