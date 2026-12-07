import * as THREE from 'three/webgpu'
import { dot, float, max, mix, normalize, positionLocal, pow, smoothstep, uniform, vec3 } from 'three/tsl'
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

interface CoastSite {
  lat: number
  lon: number
  seawardAngle: number
  quarterSign: number
  boatOffset: [number, number]
  focusOffset: [number, number]
  focusOrigin: [number, number, number]
}

const initialPreset: PresetName =
  urlPreset === 'storm' || urlPreset === 'calm' || urlPreset === 'breeze' ? urlPreset : 'breeze'

let orbitControls: OrbitControls | null = null
let surfaceControls: SurfaceControls | null = null
const sunDir = new THREE.Vector3(-0.704, -0.087, 0.704).normalize()
if (planet) {
  const sunAnchor = world.frameAt(12, -165).origin
  sunDir.set(sunAnchor[0], sunAnchor[1], sunAnchor[2]).normalize()
}

const locateCoast = (): CoastSite => {
  const probe = createSample()
  const sea = world.options.seaLevel
  const R = world.options.radius
  const deg = 180 / Math.PI
  let bestSite: CoastSite | null = null
  let bestScore = -Infinity

  for (let lat = 32; lat >= -32; lat -= 1.25) {
    for (let lon = -160; lon <= 160; lon += 1.25) {
      const f0 = world.frameAt(lat, lon)
      world.sampleAt(f0.origin[0], f0.origin[1], f0.origin[2], probe)
      if (probe.continentalness <= -0.1 || probe.continentalness >= 0.1) continue
      if (probe.elevation <= sea - 20 || probe.elevation >= sea + 55) continue

      // Walk along local elevation gradient to land right on a verified shoreline crossing.
      let lx = 0
      let lz = 0
      for (let step = 0; step < 14; step++) {
        const h = f0.height(lx, lz)
        if (h >= sea + 0.6 && h <= sea + 3.2) break
        const eps = 14
        const gx = (f0.height(lx + eps, lz) - f0.height(lx - eps, lz)) / (2 * eps)
        const gz = (f0.height(lx, lz + eps) - f0.height(lx, lz - eps)) / (2 * eps)
        const gl = Math.hypot(gx, gz)
        if (gl < 1e-4) break
        const move = THREE.MathUtils.clamp((sea + 1.8 - h) / gl, -180, 180)
        lx += (gx / gl) * move
        lz += (gz / gl) * move
      }

      const base = f0.basePoint(lx, lz)
      const len = Math.hypot(base[0], base[1], base[2]) || 1
      const cLat = Math.asin(THREE.MathUtils.clamp(base[1] / len, -1, 1)) * deg
      const cLon = Math.atan2(base[0], base[2]) * deg
      const cf = world.frameAt(cLat, cLon)
      const h0 = cf.height(0, 0)
      if (h0 < sea + 0.5 || h0 > sea + 4.0) continue

      // Verify both submerged seabed (<= sea - 3 m) and rising coastal land (>= sea + 3 m) within 120 m.
      let hasSeaWithin120 = false
      let hasLandWithin120 = false
      let bestAngle = 0
      let bestOpenScore = -Infinity
      let bestBoatDist = 75
      let peakHeadland = h0

      for (let a = 0; a < 16; a++) {
        const t = (a / 16) * Math.PI * 2
        const ca = Math.cos(t)
        const sa = Math.sin(t)
        const h60 = cf.height(ca * 60, sa * 60)
        const h90 = cf.height(ca * 90, sa * 90)
        const h120 = cf.height(ca * 120, sa * 120)
        if (Math.min(h60, h90, h120) <= sea - 3.0) hasSeaWithin120 = true
        if (Math.max(h60, h90, h120) >= sea + 3.2) hasLandWithin120 = true
        peakHeadland = Math.max(peakHeadland, cf.height(ca * 220, sa * 220), cf.height(ca * 420, sa * 420))

        // Open bay test: submerged mooring within 60-95 m + deep open ocean out at 250 m & 650 m.
        let moorDist = -1
        for (const r of [60, 72, 84, 96]) {
          if (cf.height(ca * r, sa * r) <= sea - 3.0) {
            moorDist = r
            break
          }
        }
        if (moorDist < 0) continue
        const h250 = cf.height(ca * 250, sa * 250)
        const h650 = cf.height(ca * 650, sa * 650)
        if (h250 > sea - 4.0 || h650 > sea - 5.0) continue

        const flankLeft = cf.height(Math.cos(t + 0.85) * 140, Math.sin(t + 0.85) * 140)
        const flankRight = cf.height(Math.cos(t - 0.85) * 140, Math.sin(t - 0.85) * 140)
        const headlandBonus = THREE.MathUtils.clamp((Math.max(flankLeft, flankRight) - sea) / 45, 0, 1.5)
        const moorDepth = sea - cf.height(ca * moorDist, sa * moorDist)
        const openScore = -h650 * 0.04 + headlandBonus * 2.2 - Math.abs(moorDepth - 6.5) * 0.2
        if (openScore > bestOpenScore) {
          bestOpenScore = openScore
          bestAngle = t
          bestBoatDist = moorDist
        }
      }

      if (!hasSeaWithin120 || !hasLandWithin120 || bestOpenScore === -Infinity) continue

      // Choose quartering side (+0.42 or -0.42 rad) with clearest foreground & nicest headland framing.
      const bx = Math.cos(bestAngle) * bestBoatDist
      const bz = Math.sin(bestAngle) * bestBoatDist
      const fx = bx * 0.52
      const fz = bz * 0.52
      let chosenSign = 1
      let clearScore = -Infinity
      for (const sign of [1, -1]) {
        const az = Math.PI - bestAngle + sign * 0.42
        // Camera direction in (east, south) is (cos(az), -sin(az)) because south = -north.
        const camDirE = Math.cos(az)
        const camDirS = -Math.sin(az)
        const camH = cf.height(fx + camDirE * 95, fz + camDirS * 95)
        const camH140 = cf.height(fx + camDirE * 140, fz + camDirS * 140)
        const camEye = Math.max(sea + 15, camH + 6)
        const sight = Math.min(
          camEye - cf.height(fx + camDirE * 40, fz + camDirS * 40),
          camEye - cf.height(fx + camDirE * 15, fz + camDirS * 15)
        )
        const sideHeadland = cf.height(Math.cos(bestAngle + sign * 0.9) * 180, Math.sin(bestAngle + sign * 0.9) * 180)
        const qScore =
          sight * 0.6 +
          THREE.MathUtils.clamp((sideHeadland - sea) / 30, -0.5, 1.2) * 3 -
          Math.max(0, camH - 25) * 0.25 -
          Math.max(0, camH140 - 22) * 0.35
        if (qScore > clearScore) {
          clearScore = qScore
          chosenSign = sign
        }
      }

      if (clearScore < -4) continue
      const fBase = cf.basePoint(fx, fz)
      const fLen = Math.hypot(fBase[0], fBase[1], fBase[2]) || 1
      const reliefScore = THREE.MathUtils.clamp((peakHeadland - sea) / 90, 0, 1.4)
      const siteScore = bestOpenScore + clearScore * 0.4 + reliefScore * 1.5 - Math.abs(cLat) * 0.03
      if (siteScore > bestScore) {
        bestScore = siteScore
        bestSite = {
          lat: cLat,
          lon: cLon,
          seawardAngle: bestAngle,
          quarterSign: chosenSign,
          boatOffset: [bx, bz],
          focusOffset: [fx, fz],
          focusOrigin: [(fBase[0] / fLen) * R, (fBase[1] / fLen) * R, (fBase[2] / fLen) * R]
        }
      }
    }
  }

  if (bestSite) return bestSite
  const fallbackFrame = world.frameAt(originLat, originLon)
  return {
    lat: originLat,
    lon: originLon,
    seawardAngle: 0,
    quarterSign: 1,
    boatOffset: [65, 0],
    focusOffset: [32, 0],
    focusOrigin: [...fallbackFrame.origin]
  }
}

const coastSite = planet ? locateCoast() : null
const findCoast = (): [number, number] => (coastSite ? [coastSite.lat, coastSite.lon] : [originLat, originLon])

const coastDistanceFor = (name: PresetName) => (name === 'calm' ? 82 : name === 'storm' ? 145 : 132)
const coastElevationFor = (name: PresetName) => (name === 'calm' ? 0.16 : name === 'storm' ? 0.16 : 0.175)
const coastAzimuth = (site: CoastSite) => Math.PI - site.seawardAngle + site.quarterSign * 0.42

if (planet && coastSite) {
  const startOrbit = urlView === 'orbit'
  if (!startOrbit) {
    // Derive sun direction relative to the chosen coastal frame: ~30° elevation, quartering across
    // the seaward bay for crisp specular wave highlights, sunlit terrain relief, and sail contrast.
    const cf = world.frameAt(coastSite.lat, coastSite.lon)
    const cUp = new THREE.Vector3(...cf.up)
    const cEast = new THREE.Vector3(...cf.east)
    const cSouth = new THREE.Vector3(...cf.north).negate()
    const sunAngle = coastSite.seawardAngle - coastSite.quarterSign * 0.78
    const sunEl = 0.52
    sunDir
      .copy(cUp)
      .multiplyScalar(Math.sin(sunEl))
      .addScaledVector(cEast, Math.cos(sunEl) * Math.cos(sunAngle))
      .addScaledVector(cSouth, Math.cos(sunEl) * Math.sin(sunAngle))
      .normalize()
  }
  surfaceControls = new SurfaceControls(camera, renderer.domElement, world, {
    focus: startOrbit ? world.frameAt(originLat, originLon).origin : coastSite.focusOrigin,
    distance: startOrbit ? 264_000 : coastDistanceFor(initialPreset),
    azimuth: startOrbit ? 0.6 : coastAzimuth(coastSite),
    elevation: startOrbit ? 0.45 : coastElevationFor(initialPreset),
    minElevation: 0.05
  })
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
let skyFill: THREE.DirectionalLight | null = null
let ambientFill: THREE.AmbientLight | null = null
let weather: Weather | null = null
let atmosphere: WeatherAtmosphere | null = null
let clouds: WeatherClouds | null = null
let planetTex: PlanetTextures | null = null

const skyDay = new THREE.Color('#9ec3e6')
const stormFogColor = new THREE.Color('#4e5a68')
const spaceColor = new THREE.Color('#010207')
const focusUp = new THREE.Vector3(0, 1, 0)
const planetFogBase = new THREE.Color()
{
  const o0 = currentOrigin()
  const oLen = Math.hypot(o0[0], o0[1], o0[2])
  if (planet && oLen > 0) focusUp.set(o0[0] / oLen, o0[1] / oLen, o0[2] / oLen)
}

// Live procedural sky PMREM environment for planet mode (passes sky & storm overcast lighting to terrain, boat, and ocean).
const createPlanetSkyEnvironment = () => {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envScene = new THREE.Scene()
  const uUp = uniform(new THREE.Vector3(0, 1, 0))
  const uSun = uniform(sunDir.clone())
  const uZenith = uniform(new THREE.Color('#2a68cc'))
  const uHorizon = uniform(new THREE.Color('#accceb'))
  const uGround = uniform(new THREE.Color('#142430'))
  const uSolarBoost = uniform(0.75)

  const dir = normalize(positionLocal)
  const upDot = dot(dir, uUp)
  const sunDot = dot(dir, uSun)

  const skyGrad = mix(uHorizon, uZenith, pow(max(smoothstep(float(-0.02), float(0.68), upDot), 1e-4), float(0.72)))
  const solarMie = vec3(1.0, 0.92, 0.8)
    .mul(
      pow(max(sunDot, 1e-4), 14)
        .mul(0.42)
        .add(pow(max(sunDot, 1e-4), 140).mul(1.1))
    )
    .mul(uSolarBoost)
    .mul(smoothstep(float(-0.06), float(0.12), upDot))

  const envMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false })
  envMat.colorNode = mix(uGround, skyGrad.add(solarMie), smoothstep(float(-0.12), float(0.03), upDot))
  const dome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), envMat)
  envScene.add(dome)

  let target: THREE.RenderTarget | null = null
  const lastUp = new THREE.Vector3()
  const lastSun = new THREE.Vector3()
  let lastKey = ''

  const bake = (upVec: THREE.Vector3, sunDirection: THREE.Vector3, storm: boolean): THREE.RenderTarget => {
    lastUp.copy(upVec)
    lastSun.copy(sunDirection)
    lastKey = storm ? 'storm' : 'clear'
    uUp.value.copy(upVec)
    uSun.value.copy(sunDirection)
    if (storm) {
      uZenith.value.set('#364252')
      uHorizon.value.set('#647486')
      uGround.value.set('#1a2430')
      uSolarBoost.value = 0.28
    } else {
      uZenith.value.set('#2a68cc')
      uHorizon.value.set('#accceb')
      uGround.value.set('#142430')
      uSolarBoost.value = 0.78
    }
    target = pmrem.fromScene(envScene, 0, 0.1, 200, { size: 128, renderTarget: target })
    target.texture.pmremVersion++
    scene.environment = target.texture
    return target
  }

  const upInit = new THREE.Vector3(0, 1, 0)
  const o0 = currentOrigin()
  const oLen = Math.hypot(o0[0], o0[1], o0[2])
  if (oLen > 0) upInit.set(o0[0] / oLen, o0[1] / oLen, o0[2] / oLen)
  const initialTarget = bake(upInit, sunDir, initialPreset === 'storm')

  return {
    texture: initialTarget.texture,
    update: (upVec: THREE.Vector3, sunDirection: THREE.Vector3, storm: boolean) => {
      const key = storm ? 'storm' : 'clear'
      if (target && key === lastKey && lastUp.angleTo(upVec) < 0.07 && lastSun.angleTo(sunDirection) < 0.035) return
      bake(upVec, sunDirection, storm)
    },
    dispose: () => {
      dome.geometry.dispose()
      envMat.dispose()
      target?.dispose()
      pmrem.dispose()
    }
  }
}

let planetSkyEnv: ReturnType<typeof createPlanetSkyEnvironment> | null = null

if (planet) {
  scene.background = spaceColor.clone()
  scene.fog = new THREE.FogExp2(skyDay.getHex(), 0)
  sun = new THREE.DirectionalLight('#fff5e6', 3.1)
  sun.position.copy(sunDir)
  // World-+Y HemisphereLight shines groundColor onto non-+Y latitudes; keep local-up sky fill + ambient bounce instead.
  hemi = new THREE.HemisphereLight('#a9cbff', '#2b241c', 0)
  skyFill = new THREE.DirectionalLight('#a9cbff', 0.42)
  ambientFill = new THREE.AmbientLight('#4d5a6b', 0.25)
  const o0 = currentOrigin()
  const oLen = Math.hypot(o0[0], o0[1], o0[2]) || 1
  skyFill.position.set(o0[0] / oLen, o0[1] / oLen, o0[2] / oLen)
  scene.add(sun, hemi, skyFill, ambientFill)

  planetSkyEnv = createPlanetSkyEnvironment()
  scene.environmentIntensity = 0.65
  addEventListener('beforeunload', () => planetSkyEnv?.dispose())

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
let activeEnv: THREE.Texture | null = planet ? (planetSkyEnv?.texture ?? null) : (scene.environment ?? null)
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
const boatLocalUp = new THREE.Vector3(0, 1, 0)
const boatYawQuat = new THREE.Quaternion()
if (planet && coastSite) {
  const cf = world.frameAt(coastSite.lat, coastSite.lon)
  const bUp = new THREE.Vector3(...cf.up)
  const bEast = new THREE.Vector3(...cf.east)
  const bSouth = new THREE.Vector3(...cf.north).negate()
  const [bx, bz] = coastSite.boatOffset
  boatWorldPos
    .set(...cf.origin)
    .addScaledVector(bEast, bx)
    .addScaledVector(bSouth, bz)
  boatLocalUp.copy(boatWorldPos).normalize()
  boatWorldPos.copy(boatLocalUp).multiplyScalar(world.options.radius + world.options.seaLevel + 0.25)
  boat.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), boatLocalUp)
  boatYawQuat.setFromAxisAngle(boatLocalUp, -coastSite.seawardAngle + 0.95)
  boat.quaternion.premultiply(boatYawQuat)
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
      terrain.uniforms.cloudShadowStrength.value = 0.78
      sun.intensity = 3.2
      sun.color.set('#fff5e6')
      if (skyFill) {
        skyFill.color.set('#a9cbff')
        skyFill.intensity = 0.44
      }
      if (ambientFill) {
        ambientFill.color.set('#4c5f75')
        ambientFill.intensity = 0.24
      }
      scene.environmentIntensity = 0.65
      planetSkyEnv?.update(focusUp, sunDir, false)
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
    renderer.toneMappingExposure = planet ? 0.96 : 0.86
    baseFogDensity = 1 / 2600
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
      environmentIntensity: 0.92,
      specular: 0.55
    })
    rivers.set({
      detail: 0.75,
      detailSpeed: 0.85,
      roughness: 0.16,
      foam: 1.0,
      skyColor: '#36414f',
      horizonColor: '#5c6876',
      specular: 0.55
    })
    Object.assign(lakeOptions.waves, { amplitude: 0.12, choppiness: 0.72, speed: 1.3 })
    lakeOptions.whitecaps = 0.45
    lakeOptions.roughness = 0.14
    lakeOptions.detail = 0.5
    lakeOptions.skyColor = '#36414f'
    lakeOptions.horizonColor = '#5c6876'
    lakeOptions.specular = 0.55
    lakes?.set({ ...structuredClone(lakeOptions), origin: currentOrigin(), sun, environment: activeEnv })
    if (planet && weather && clouds && atmosphere) {
      weather.set({ fronts: { coverage: 0.85 }, storms: { chance: 1 }, wind: { speed: 24, gustiness: 0.8 } })
      clouds.set({
        coverage: 0.28,
        opacity: 0.94,
        tint: '#7c8898',
        undersideTint: '#2b3646',
        stormTint: '#161f2b',
        silverLining: 0.32
      })
      clouds.rebake(0)
      atmosphere.set({ mie: 2.3, sunIntensity: 9.5 })
      terrain.uniforms.cloudShadowStrength.value = 0.35
      sun.intensity = 1.45
      sun.color.set('#cfdbe8')
      if (skyFill) {
        skyFill.color.set('#8094aa')
        skyFill.intensity = 0.62
      }
      if (ambientFill) {
        ambientFill.color.set('#4e5d6f')
        ambientFill.intensity = 0.42
      }
      scene.environmentIntensity = 0.78
      planetSkyEnv?.update(focusUp, sunDir, true)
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
      terrain.uniforms.cloudShadowStrength.value = 0.78
      sun.intensity = 3.1
      sun.color.set('#fff5e6')
      if (skyFill) {
        skyFill.color.set('#a9cbff')
        skyFill.intensity = 0.42
      }
      if (ambientFill) {
        ambientFill.color.set('#4d5a6b')
        ambientFill.intensity = 0.25
      }
      scene.environmentIntensity = 0.65
      planetSkyEnv?.update(focusUp, sunDir, false)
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
  if (planet && surfaceControls && ui.view === 'coast' && coastSite) {
    surfaceControls.lookAt(coastSite.focusOrigin, coastDistanceFor(name), {
      azimuth: coastAzimuth(coastSite),
      elevation: coastElevationFor(name)
    })
    surfaceControls.update()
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
      if (v === 'coast' && coastSite) {
        surfaceControls.lookAt(coastSite.focusOrigin, coastDistanceFor(ui.preset), {
          azimuth: coastAzimuth(coastSite),
          elevation: coastElevationFor(ui.preset)
        })
      } else {
        surfaceControls.lookAt(world.frameAt(originLat, originLon).origin, 264_000, { azimuth: 0.6, elevation: 0.45 })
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
    const oLen = Math.hypot(origin[0], origin[1], origin[2])
    if (oLen > 0) focusUp.set(origin[0] / oLen, origin[1] / oLen, origin[2] / oLen)
    skyFill?.position.copy(focusUp)
    planetSkyEnv?.update(focusUp, sunDir, ui.preset === 'storm')

    clouds?.setOrigin(origin).setSunDirection(sunDir).update(weatherTime)
    atmosphere?.setOrigin(origin).setSunDirection(sunDir).update()
    terrain.setPlanetFrame([-origin[0], -origin[1], -origin[2]], world.options.radius, [sunDir.x, sunDir.y, sunDir.z])
    if (clouds) terrain.uniforms.cloudOffset.value = clouds.driftOffset

    const alt = surfaceControls ? surfaceControls.altitude : ocean.stats.altitude
    oceanOpacity = 1 - THREE.MathUtils.smoothstep(alt, 10_000, 20_000)
    ocean.uniforms.opacity.value = oceanOpacity
    ocean.object.visible = oceanOpacity > 0.005
    rivers.object.visible = (surfaceControls?.distance ?? 0) < 8000

    const bx = boatWorldPos.x - origin[0]
    const by = boatWorldPos.y - origin[1]
    const bz = boatWorldPos.z - origin[2]
    const bw = ocean.waterAt(bx, by, bz)
    boat.position.set(bw.surface[0], bw.surface[1], bw.surface[2]).addScaledVector(boatLocalUp, 0.25)
    boat.visible = (surfaceControls?.distance ?? 0) < 4000

    // Bridge sea-level atmospheric haze / storm squall fog smoothly below cloud altitude before aerialVeil takes over.
    const atmoHeight = Math.max(100, atmosphere?.options.height ?? 4400)
    const veilBridge = atmosphere?.options.enabled ? THREE.MathUtils.smoothstep(alt, 0, atmoHeight * 1.1) : 0
    const thin = THREE.MathUtils.smoothstep(Math.log10(Math.max(0, alt) + 1), 3.1, 4.1)
    const fog = scene.fog as THREE.FogExp2
    planetFogBase.copy(ui.preset === 'storm' ? stormFogColor : skyDay)
    fog.color.copy(planetFogBase).lerp(spaceColor, thin)
    const distFog = Math.min(0.0012, (baseFogDensity * stormFogBoost) / Math.max(0.75, 1 + alt * 0.0005))
    fog.density = (1 - veilBridge) * (1 - thin) * distFog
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
