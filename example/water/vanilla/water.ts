import * as THREE from 'three/webgpu'
import {
  dot,
  float,
  max,
  mix,
  mx_noise_float,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  uniform,
  vec3
} from 'three/tsl'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  SurfaceControls,
  World,
  WorldTerrain,
  bakePlanetMapsAsync,
  createPlanetTextures,
  createSample,
  earthLike,
  type LocalFrame,
  type PlanetTextures
} from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
import { Sky } from 'threejs-sky'
import {
  StateField,
  StateLook,
  Weather,
  WeatherAtmosphere,
  WeatherClouds,
  applyMaterialStatesTo
} from 'threejs-weathering'
import {
  DEFAULT_LAKES,
  DEFAULT_OCEAN,
  DEFAULT_RIVERS,
  Lakes,
  Ocean,
  Rivers,
  WaterPrepass,
  computeHydrology,
  hydrologyWaterAt,
  riverModifiers,
  waterAt,
  type HydrologyResult
} from 'threejs-water'
import { Grass, presets as grassPresets, type PresetName as GrassPresetName } from 'threejs-grass'
import { Scatter, disposeLayers } from 'threejs-scatter'
import { createVegetationLayers, setTreeEnvironment, type VegetationSpecies } from 'threejs-trees'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { DEMO_GLOBE_RADIUS } from '../../shared/globe'
import { applyCleanChromeFromSearch, installDemoShot } from '../../shared/demo-shot'
import { createShaderWarmupDismiss, getDemoLoader, warmRiversAsync, yieldToMain } from '../../shared/loading'
import { detectWebGPU } from '../../shared/demo-world-config'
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
const demoLoader = getDemoLoader()
const initTask = demoLoader.task('init', 15, 'Initializing WebGPU renderer…')
const skyTask = demoLoader.task('sky', 35, 'Waiting for terrain setup…')
const waterTask = demoLoader.task('water', 30, 'Preparing ocean & rivers…')
const floraTask = demoLoader.task('flora', 20, 'Preparing shoreline flora…')

const webgpu = await detectWebGPU(params)
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false,
  reversedDepthBuffer: planet && webgpu,
  logarithmicDepthBuffer: planet && !webgpu,
  forceWebGL: params.has('webgl') || !webgpu
})
const loaderDismiss = createShaderWarmupDismiss(demoLoader, renderer, 4)
renderer.toneMapping = THREE.AgXToneMapping
renderer.toneMappingExposure = planet ? 1.0 : 0.9
document.body.appendChild(renderer.domElement)
await renderer.init().catch((err) => {
  demoLoader.fail(err)
  throw err
})
// Size after init, so the first presented frame is already at the final resolution.
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
initTask.done('WebGPU renderer ready')
await yieldToMain()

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
// The coastal grass below floors its coverage on all grassy land, so the terrain's turf tint (ground.grassCover)
// follows it instead of showing the sparse biome's bare soil between the blades (grass #03). The grass carpets
// every grassy biome here, so the turf follows its coverage in full.
world.set({
  ground: { grassCover: 1 },
  biomes: world.options.biomes.map((b) =>
    b.grass.preset ? { ...b, grass: { ...b.grass, coverage: Math.max(b.grass.coverage, planet ? 0.72 : 0.85) } } : b
  )
})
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

  const darkBiomes = new Set(['volcanic', 'glacier', 'mountainPeaks', 'tundra'])
  const warmCoastBiomes = new Set(['steppe', 'grassland', 'savanna', 'badlands', 'mediterranean', 'coast'])

  for (let lat = 32; lat >= -32; lat -= 1.25) {
    for (let lon = -160; lon <= 160; lon += 1.25) {
      const f0 = world.frameAt(lat, lon)
      world.sampleAt(f0.origin[0], f0.origin[1], f0.origin[2], probe)
      const b0 = world.options.biomes[probe.biomes[0]]?.id ?? ''
      if (darkBiomes.has(b0)) continue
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
      cf.sample(0, 0, probe)
      const siteBiome = world.options.biomes[probe.biomes[0]]?.id ?? ''
      if (darkBiomes.has(siteBiome)) continue
      const h0 = cf.height(0, 0)
      if (h0 < sea + 0.5 || h0 > sea + 4.0) continue

      // Reward scenic sunlit Plains/Utah/coastal biomes and nearby coastal river mouths.
      let nearRiver = false
      for (let a = 0; a < 8 && !nearRiver; a++) {
        const ang = (a / 8) * Math.PI * 2
        cf.sample(Math.cos(ang) * 140, Math.sin(ang) * 140, probe)
        if (probe.river > 0.04) nearRiver = true
      }
      const warmBonus = warmCoastBiomes.has(siteBiome) ? 1.8 : 0
      const riverBonus = nearRiver ? 1.4 : 0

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

        // Open bay test: submerged mooring within 72-108 m with clear water around the hull + deep open ocean out at 250 m & 650 m.
        let moorDist = -1
        for (const r of [72, 84, 96, 108]) {
          const mx = ca * r
          const mz = sa * r
          if (
            cf.height(mx, mz) <= sea - 3.2 &&
            cf.height(mx + 4, mz) <= sea - 2.2 &&
            cf.height(mx - 4, mz) <= sea - 2.2 &&
            cf.height(mx, mz + 4) <= sea - 2.2 &&
            cf.height(mx, mz - 4) <= sea - 2.2
          ) {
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
      // Reject candidate sites where the camera hill itself sits on volcanic/dark ground.
      const azChosen = Math.PI - bestAngle + chosenSign * 0.42
      cf.sample(fx + Math.cos(azChosen) * 65, fz - Math.sin(azChosen) * 65, probe)
      const hillBiome = world.options.biomes[probe.biomes[0]]?.id ?? ''
      if (darkBiomes.has(hillBiome)) continue
      const fBase = cf.basePoint(fx, fz)
      const fLen = Math.hypot(fBase[0], fBase[1], fBase[2]) || 1
      const reliefScore = THREE.MathUtils.clamp((peakHeadland - sea) / 90, 0, 1.4)
      const siteScore =
        bestOpenScore + clearScore * 0.4 + reliefScore * 1.5 + warmBonus + riverBonus - Math.abs(cLat) * 0.03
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

const coastDistanceFor = (name: PresetName) => (name === 'calm' ? 82 : name === 'storm' ? 145 : 132)
const coastElevationFor = (name: PresetName) => (name === 'calm' ? 0.21 : name === 'storm' ? 0.16 : 0.175)
const coastAzimuth = (site: CoastSite) => Math.PI - site.seawardAngle + site.quarterSign * 0.42

if (planet && coastSite) {
  const startOrbit = urlView === 'orbit'
  if (!startOrbit) {
    // Derive sun direction relative to the chosen coastal frame: ~32° elevation, 3/4 cross-key from behind the
    // camera shoulder so coastal tree trunks, bark, and headland slopes catch warm sun alongside wave glints.
    const cf = world.frameAt(coastSite.lat, coastSite.lon)
    const cUp = new THREE.Vector3(...cf.up)
    const cEast = new THREE.Vector3(...cf.east)
    const cSouth = new THREE.Vector3(...cf.north).negate()
    const sunAngle = coastSite.seawardAngle - coastSite.quarterSign * 2.32
    const sunEl = 0.56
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
  minChunkSize: planet ? 1 : 4,
  skirt: 0.2,
  jobsPerWorker: 4,
  buildBudget: 16,
  material: { detail: 1.0, detailScale: 1.0, detailDistance: 380, bump: 1.05, saturation: 1.1, brightness: 1.02 }
})

let lakeShoreField: StateField | null = null
if (!planet) {
  lakeShoreField = new StateField({ center: [center[0], center[1]], size: 1400, resolution: 512 })
  lakeShoreField.setOrigin(currentOrigin())
  const shoreWet = lakeShoreField.node().wetness
  const shoreNoise = mx_noise_float(positionWorld.mul(0.085))
    .mul(0.55)
    .add(mx_noise_float(positionWorld.mul(0.27)).mul(0.45))
  const shoreMud = smoothstep(0.14, 0.84, shoreWet.add(shoreNoise.mul(0.22).mul(smoothstep(0.02, 0.22, shoreWet))))
  const baseColorNode = terrain.material.colorNode as THREE.Node<'vec3'>
  const bankTone = mix(vec3(0.22, 0.17, 0.095), vec3(0.11, 0.088, 0.052), smoothstep(0.42, 0.92, shoreWet)).mul(
    float(1).add(shoreNoise.mul(0.16))
  )
  terrain.material.colorNode = mix(baseColorNode, bankTone, shoreMud.mul(0.68))
  applyMaterialStatesTo(
    terrain.material,
    { wetness: shoreWet },
    {
      look: new StateLook({ wetDarkening: 0.34, wetSaturation: 0.88, wetRoughness: 0.72, puddles: 0 }),
      streaks: false
    }
  )
  addEventListener('beforeunload', () => lakeShoreField?.texture.dispose())
}

let sky: Sky | null = null
let sun: THREE.DirectionalLight
let hemi: THREE.HemisphereLight
let skyFill: THREE.DirectionalLight | null = null
let bounceFill: THREE.DirectionalLight | null = null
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
  const uGround = uniform(new THREE.Color('#72604b'))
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
      uHorizon.value.set('#6e7f92')
      uGround.value.set('#4c5764')
      uSolarBoost.value = 0.28
    } else {
      uZenith.value.set('#2a68cc')
      uHorizon.value.set('#accceb')
      uGround.value.set('#7a6852')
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
  // World-+Y HemisphereLight shines groundColor onto non-+Y latitudes; pair zenith skyFill with a gentle
  // horizon-level warm terrain/sky bounce fill so vertical tree bark stays naturally lit from all sides.
  hemi = new THREE.HemisphereLight('#a9cbff', '#2b241c', 0)
  skyFill = new THREE.DirectionalLight('#bfd4f2', 0.55)
  bounceFill = new THREE.DirectionalLight('#ccb79b', 0.42)
  ambientFill = new THREE.AmbientLight('#b8b6ad', 0.58)
  const o0 = currentOrigin()
  const oLen = Math.hypot(o0[0], o0[1], o0[2]) || 1
  const upVec0 = new THREE.Vector3(o0[0] / oLen, o0[1] / oLen, o0[2] / oLen)
  skyFill.position.copy(upVec0)
  bounceFill.position.copy(upVec0).multiplyScalar(0.32).addScaledVector(sunDir, -0.95).normalize()
  scene.add(sun, hemi, skyFill, bounceFill, ambientFill)

  planetSkyEnv = createPlanetSkyEnvironment()
  scene.environmentIntensity = 0.85
  addEventListener('beforeunload', () => planetSkyEnv?.dispose())

  weather = new Weather({ seed: world.options.seed, fronts: { coverage: -0.18 } }, world)
  atmosphere = new WeatherAtmosphere({ weather, camera, height: 4400, stars: 0.85, aerialStrength: 0.45 })
  clouds = await WeatherClouds.create({
    weather,
    camera,
    altitude: 2200,
    coverage: -0.08,
    opacity: 0.78,
    mapWidth: 2048,
    mapHeight: 1024,
    budgetMs: 12,
    onProgress: (f, d) => skyTask.update(f * 0.45, d)
  })
  scene.add(atmosphere.object, clouds.object)

  const baked = await bakePlanetMapsAsync(world, {
    width: 2048,
    height: 1024,
    budgetMs: 12,
    onProgress: (f, d) => skyTask.update(0.45 + f * 0.5, d)
  })
  planetTex = createPlanetTextures(baked)
  terrain.setPlanetMaps({
    albedoMap: planetTex.albedoMap,
    surfaceMaskMap: planetTex.surfaceMaskMap,
    cloudMap: clouds.cloudMap,
    cloudShadowStrength: 0.78,
    cloudAltitude: clouds.options.altitude
  })
  skyTask.done('Sky & planet textures ready')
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
    clouds: { enabled: false },
    onProgress: (f, d) => skyTask.update(f * 0.5, d)
  })
  sky.setTimeOfDay(10.5)
  if (orbitControls) sky.follow(orbitControls.target)
  sky.update(0)
  sun = sky.sun
  hemi = new THREE.HemisphereLight('#bfd8ff', '#544a3a', 0.42)
  scene.add(hemi)

  weather = new Weather({ seed: world.options.seed, fronts: { coverage: -0.22 }, wind: { speed: 8 } }, world)
  clouds = await WeatherClouds.create({
    weather,
    camera,
    altitude: 1450,
    coverage: 0.18,
    opacity: 0.88,
    mapWidth: 1024,
    mapHeight: 512,
    budgetMs: 12,
    onProgress: (f, d) => skyTask.update(0.5 + f * 0.5, d)
  })
  scene.add(clouds.object)
  skyTask.done('Sky & clouds ready')
}
await yieldToMain()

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
  surfaceOffset: 0,
  prepass,
  onProgress: (f, d) => waterTask.update(0.2 + f * 0.4, d)
})
await warmRiversAsync(rivers, 600, (f, d) => waterTask.update(0.6 + f * 0.4, d))
waterTask.done('Ocean & rivers ready')
await yieldToMain()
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
// Modelled at half size; 2× gives a real ~9 m cruising sloop (3.6 m beam, ~10 m mast) next to 0.3 m steppe grass.
boat.scale.setScalar(2)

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
  const bEast = new THREE.Vector3(...cf.east)
  const bSouth = new THREE.Vector3(...cf.north).negate()
  const [bx, bz] = coastSite.boatOffset
  boatWorldPos
    .set(...cf.origin)
    .addScaledVector(bEast, bx)
    .addScaledVector(bSouth, bz)
  boatLocalUp.copy(boatWorldPos).normalize()
  boatWorldPos.copy(boatLocalUp).multiplyScalar(world.options.radius + world.options.seaLevel + 0.16)
  boat.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), boatLocalUp)
  boatYawQuat.setFromAxisAngle(boatLocalUp, -coastSite.seawardAngle + 0.95)
  boat.quaternion.premultiply(boatYawQuat)
} else {
  const flatSea = world.options.seaLevel
  let flatMoorDist = 56
  for (const r of [48, 60, 74, 90, 108]) {
    const px = center[0] + Math.cos(seaAngle) * r + Math.cos(seaAngle + Math.PI / 2) * 10
    const pz = center[1] + Math.sin(seaAngle) * r + Math.sin(seaAngle + Math.PI / 2) * 10
    if (
      frame.height(px, pz) <= flatSea - 2.5 &&
      frame.height(px + 4, pz) <= flatSea - 1.6 &&
      frame.height(px - 4, pz) <= flatSea - 1.6
    ) {
      flatMoorDist = r
      break
    }
  }
  const mooring = local(
    Math.cos(seaAngle) * flatMoorDist + Math.cos(seaAngle + Math.PI / 2) * 10,
    0,
    Math.sin(seaAngle) * flatMoorDist + Math.sin(seaAngle + Math.PI / 2) * 10
  )
  boat.position.set(mooring.x, 0, mooring.z)
  boat.position.y = boatSurfaceY() + 0.18
  boat.rotation.y = -seaAngle + 0.85
}
scene.add(boat)

// Coastal Plains & Utah flora scatter + detail-optimized universal ambient grass.
const floraFrame: LocalFrame = planet && coastSite ? world.frameAt(coastSite.lat, coastSite.lon) : frame
const floraSample = createSample(8)
const grassSample = createSample(8)
const grassColorSample = createSample(8)
const seaElev = world.options.seaLevel
const rawCacheSample = createSample(8)
let lastRawX = NaN
let lastRawZ = NaN
const copyWorldSample = (src: typeof rawCacheSample, dst: typeof rawCacheSample) => {
  dst.elevation = src.elevation
  dst.continentalness = src.continentalness
  dst.erosion = src.erosion
  dst.mountain = src.mountain
  dst.temperature = src.temperature
  dst.moisture = src.moisture
  dst.valley = src.valley
  dst.river = src.river
  dst.waterLevel = src.waterLevel
  dst.count = src.count
  for (let i = 0; i < src.count; i++) {
    dst.biomes[i] = src.biomes[i]
    dst.weights[i] = src.weights[i]
  }
  return dst
}
const sampleRaw = (lx: number, lz: number, out: typeof floraSample) => {
  if (lx !== lastRawX || lz !== lastRawZ) {
    lastRawX = lx
    lastRawZ = lz
    if (planet) {
      const bp = floraFrame.basePoint(lx, lz)
      world.sampleAt(bp[0], bp[1], bp[2], rawCacheSample)
    } else {
      floraFrame.sample(lx, lz, rawCacheSample)
    }
  }
  return copyWorldSample(rawCacheSample, out)
}
const boatLocalLx = planet && coastSite ? coastSite.boatOffset[0] : center[0] + boat.position.dot(east)
const boatLocalLz = planet && coastSite ? coastSite.boatOffset[1] : center[1] + boat.position.dot(south)
const sightFocusLx = planet && coastSite ? coastSite.focusOffset[0] : center[0] + Math.cos(seaAngle) * 45
const sightFocusLz = planet && coastSite ? coastSite.focusOffset[1] : center[1] + Math.sin(seaAngle) * 45

let activeHydrology: HydrologyResult | null = null
const hydroProbe = { kind: 'none' as 'none' | 'sea' | 'lake' | 'river', level: NaN, depth: 0, flowX: 0, flowZ: 0 }
const isNearHydrologyWater = (lx: number, lz: number, margin: number): boolean => {
  if (!activeHydrology) return false
  for (const [dx, dz] of [
    [0, 0],
    [margin, 0],
    [-margin, 0],
    [0, margin],
    [0, -margin]
  ]) {
    const h = hydrologyWaterAt(activeHydrology, lx + dx, lz + dz, hydroProbe)
    if (h.kind !== 'none' && h.depth > -0.5) return true
  }
  return false
}

// Keep tall trees clear of every camera lens position and the foreground sightlines toward boat/coast.
const cameraPositions: readonly [number, number][] =
  planet && coastSite
    ? (['calm', 'breeze', 'storm'] as const).map((preset) => {
        const d = coastDistanceFor(preset) * Math.cos(coastElevationFor(preset))
        const az = coastAzimuth(coastSite)
        return [coastSite.focusOffset[0] + Math.cos(az) * d, coastSite.focusOffset[1] - Math.sin(az) * d]
      })
    : [[center[0] - Math.cos(seaAngle) * 130, center[1] - Math.sin(seaAngle) * 130]]

const distPointToSeg = (px: number, pz: number, ax: number, az: number, bx: number, bz: number): number => {
  const abx = bx - ax
  const abz = bz - az
  const len2 = abx * abx + abz * abz
  if (len2 < 1e-6) return Math.hypot(px - ax, pz - az)
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / len2))
  return Math.hypot(px - (ax + t * abx), pz - (az + t * abz))
}
const isInCameraCorridor = (lx: number, lz: number): boolean => {
  if (Math.hypot(lx - sightFocusLx, lz - sightFocusLz) < 28) return true
  for (const [cx, cz] of cameraPositions) {
    if (Math.hypot(lx - cx, lz - cz) < 28) return true
    if (distPointToSeg(lx, lz, cx, cz, boatLocalLx, boatLocalLz) < 18) return true
  }
  return false
}

const COAST_SPECIES: VegetationSpecies[] = [
  {
    name: 'sagebrush',
    density: 0.42,
    group: 'shrub',
    spacing: 3.0,
    maxSlope: 0.82,
    cluster: { scale: 42, threshold: 0.36, strength: 0.72 }
  },
  {
    name: 'rabbitbrush',
    density: 0.34,
    group: 'shrub',
    spacing: 3.0,
    maxSlope: 0.82,
    cluster: { scale: 38, threshold: 0.4, strength: 0.7 }
  },
  {
    name: 'creosote',
    density: 0.24,
    group: 'shrub',
    spacing: 3.4,
    maxSlope: 0.8,
    cluster: { scale: 48, threshold: 0.44, strength: 0.68 }
  },
  {
    name: 'yucca',
    density: 0.2,
    group: 'shrub',
    spacing: 3.2,
    maxSlope: 0.8,
    cluster: { scale: 44, threshold: 0.46, strength: 0.7 }
  },
  {
    name: 'savannahGrass',
    density: 0.48,
    group: 'understory',
    spacing: 2.1,
    maxSlope: 0.84,
    cluster: { scale: 28, threshold: 0.36, strength: 0.74 }
  },
  {
    name: 'bunchgrass',
    density: 0.52,
    group: 'understory',
    spacing: 2.0,
    maxSlope: 0.86,
    cluster: { scale: 24, threshold: 0.34, strength: 0.72 }
  },
  {
    name: 'fern',
    density: 0.28,
    group: 'understory',
    spacing: 2.1,
    maxSlope: 0.8,
    cluster: { scale: 26, threshold: 0.44, strength: 0.7 }
  },
  {
    name: 'juniper',
    density: 0.26,
    group: 'aridWoodland',
    spacing: 7.5,
    maxSlope: 0.74,
    cluster: { scale: 72, threshold: 0.44, strength: 0.76 }
  },
  {
    name: 'pinyon',
    density: 0.24,
    group: 'aridWoodland',
    spacing: 8.0,
    maxSlope: 0.74,
    cluster: { scale: 78, threshold: 0.46, strength: 0.76 }
  },
  {
    name: 'scrubOak',
    density: 0.28,
    group: 'aridWoodland',
    spacing: 6.5,
    maxSlope: 0.76,
    cluster: { scale: 68, threshold: 0.42, strength: 0.74 }
  },
  {
    name: 'cottonwood',
    density: 0.22,
    group: 'broadleaf',
    spacing: 10.5,
    maxSlope: 0.6,
    cluster: { scale: 88, threshold: 0.46, strength: 0.78 }
  },
  {
    name: 'oak',
    density: 0.2,
    group: 'broadleaf',
    spacing: 10.5,
    maxSlope: 0.65,
    cluster: { scale: 95, threshold: 0.45, strength: 0.76 }
  },
  { name: 'boulder', density: 0.14 },
  { name: 'rock', density: 0.2 }
]

const SMALL_FLORA_RE = /^(sagebrush|rabbitbrush|creosote|yucca|savannahGrass|bunchgrass|fern|boulder|rock)$/
const floraSeed = typeof world.options.seed === 'number' ? world.options.seed : 7
const scatterLayers = await createVegetationLayers({
  species: COAST_SPECIES,
  variants: 1,
  seed: floraSeed,
  simplifiedDetail: 0.35,
  castShadow: true,
  renderer: null,
  onProgress: (done, total, d) => floraTask.update((total > 0 ? done / total : 1) * 0.55, d),
  density: (name, lx, lz) => {
    sampleRaw(lx, lz, floraSample)
    const aboveSea = floraSample.elevation - seaElev
    const aboveWater = Number.isNaN(floraSample.waterLevel) ? Infinity : floraSample.elevation - floraSample.waterLevel
    const riverFree = activeHydrology ? !isNearHydrologyWater(lx, lz, 2.4) : floraSample.river <= 0.012
    if (!riverFree || aboveSea < 0.75 || aboveWater < 0.55) return 0
    if (floraSample.temperature < world.options.ground.snowTemperature) return 0
    if (Math.hypot(lx - boatLocalLx, lz - boatLocalLz) < 14) return 0
    for (const [cx, cz] of cameraPositions) {
      if (Math.hypot(lx - cx, lz - cz) < 9.5) return 0
    }
    const isSmall = SMALL_FLORA_RE.test(name)
    if (!isSmall && (aboveSea < 2.4 || isInCameraCorridor(lx, lz))) return 0
    let w = 0
    for (let k = 0; k < floraSample.count; k++) {
      const b = world.options.biomes[floraSample.biomes[k]]
      const entry = b?.scatter.find((e) => e.species === name)
      if (entry) w += floraSample.weights[k] * entry.probability
    }
    if (w > 0) return Math.min(1, w * (isSmall ? 1.35 : 0.9))
    // Keep bare coastal bluffs organically vegetated with Plains/Utah low scrub & foothill trees above beaches.
    const shoreFactor = THREE.MathUtils.smoothstep(aboveSea, 0.9, 3.2)
    if (name === 'sagebrush' || name === 'bunchgrass' || name === 'savannahGrass') return 0.34 * shoreFactor
    if (name === 'rabbitbrush' || name === 'creosote' || name === 'yucca') return 0.22 * shoreFactor
    if (name === 'rock' || name === 'boulder') return 0.18
    if (name === 'juniper' || name === 'scrubOak' || name === 'pinyon')
      return 0.16 * THREE.MathUtils.smoothstep(aboveSea, 2.4, 8.0)
    if (name === 'cottonwood' && floraSample.valley > 0.15)
      return 0.24 * THREE.MathUtils.smoothstep(aboveWater, 0.55, 2.5)
    return 0
  }
})
const floraScatter = await Scatter.createAsync({
  camera,
  scene,
  frame: floraFrame,
  origin: currentOrigin(),
  terrain: floraFrame.height,
  layers: scatterLayers,
  seed: floraSeed,
  maxDistance: 360,
  buildBudget: 3,
  warmupMs: 900,
  onProgress: (f, d) => floraTask.update(0.55 + f * 0.2, d)
})

const biomeTintTable = new Float32Array(world.options.biomes.length * 3)
{
  const baseStyle = grassPresets.utahSteppe
  const bc0 = new THREE.Color(baseStyle.baseColor)
  const bc1 = new THREE.Color(baseStyle.tipColor)
  const bm = [bc0.r * 0.45 + bc1.r * 0.55, bc0.g * 0.45 + bc1.g * 0.55, bc0.b * 0.45 + bc1.b * 0.55]
  const tc0 = new THREE.Color()
  const tc1 = new THREE.Color()
  const gc = new THREE.Color()
  for (let i = 0; i < world.options.biomes.length; i++) {
    const b = world.options.biomes[i]
    const pName = (b.grass.preset && b.grass.preset in grassPresets ? b.grass.preset : 'utahSteppe') as GrassPresetName
    const st = grassPresets[pName]
    tc0.set(st.baseColor)
    tc1.set(st.tipColor)
    gc.set(b.groundTint)
    const tr = (tc0.r * 0.45 + tc1.r * 0.55) * 0.72 + bm[0] * gc.r * 1.25 * 0.28
    const tg = (tc0.g * 0.45 + tc1.g * 0.55) * 0.72 + bm[1] * gc.g * 1.25 * 0.28
    const tb = (tc0.b * 0.45 + tc1.b * 0.55) * 0.72 + bm[2] * gc.b * 1.25 * 0.28
    biomeTintTable[i * 3] = Math.min(1.45, Math.max(0.92, (tr + 0.04) / (bm[0] + 0.04)))
    biomeTintTable[i * 3 + 1] = Math.min(1.45, Math.max(0.92, (tg + 0.04) / (bm[1] + 0.04)))
    biomeTintTable[i * 3 + 2] = Math.min(1.45, Math.max(0.92, (tb + 0.04) / (bm[2] + 0.04)))
  }
}
const grassColorOut: [number, number, number] = [1, 1, 1]
const floraGrassTerrain = (lx: number, lz: number) => {
  sampleRaw(lx, lz, grassSample)
  const aboveSea = grassSample.elevation - seaElev
  const aboveWater = Number.isNaN(grassSample.waterLevel) ? Infinity : grassSample.elevation - grassSample.waterLevel
  const riverFree = activeHydrology ? !isNearHydrologyWater(lx, lz, 1.2) : grassSample.river <= 0.012
  if (!riverFree || aboveSea < 0.9 || aboveWater < 0.55) return NaN
  if (grassSample.temperature < world.options.ground.snowTemperature) return NaN
  return floraFrame.height(lx, lz)
}
const floraGrass = await Grass.create({
  camera,
  scene,
  renderer,
  frame: floraFrame,
  origin: currentOrigin(),
  terrain: floraGrassTerrain,
  sun,
  preset: 'utahSteppe',
  type: 'blades',
  detail: 'ambient',
  tileSize: 25,
  maxDistance: 135,
  bladeWidth: 0.048,
  maxBladeHeight: 0.34,
  cameraClearance: 2.8,
  maxSlope: 0.82,
  buildBudget: 4,
  onProgress: (f, d) => floraTask.update(0.75 + f * 0.25, d),
  density: (lx, lz) => {
    sampleRaw(lx, lz, floraSample)
    const aboveSea = floraSample.elevation - seaElev
    const aboveWater = Number.isNaN(floraSample.waterLevel) ? Infinity : floraSample.elevation - floraSample.waterLevel
    const riverFree = activeHydrology ? !isNearHydrologyWater(lx, lz, 1.2) : floraSample.river <= 0.012
    if (!riverFree || aboveSea < 0.9 || aboveWater < 0.55) return 0
    const seaFade = THREE.MathUtils.smoothstep(aboveSea, 0.9, 2.5)
    const waterFade = Number.isNaN(floraSample.waterLevel) ? 1 : THREE.MathUtils.smoothstep(aboveWater, 0.55, 1.5)
    const snowFade = THREE.MathUtils.smoothstep(
      floraSample.temperature,
      world.options.ground.snowTemperature,
      world.options.ground.snowTemperature + 3.0
    )
    let cov = 0
    for (let k = 0; k < floraSample.count; k++) {
      const b = world.options.biomes[floraSample.biomes[k]]
      if (b?.grass.preset) cov += floraSample.weights[k] * b.grass.coverage
    }
    const baseCov = cov > 0.02 ? Math.max(cov, planet ? 0.72 : 0.85) : planet ? 0.65 : 0.82
    return Math.min(1, baseCov * seaFade * waterFade * snowFade)
  },
  sampleColor: (lx, lz) => {
    sampleRaw(lx, lz, grassColorSample)
    let r = 0,
      g = 0,
      b = 0,
      wSum = 0
    for (let k = 0; k < grassColorSample.count; k++) {
      const idx = grassColorSample.biomes[k]
      const w = grassColorSample.weights[k]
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
addEventListener('beforeunload', () => {
  floraGrass.dispose()
  floraScatter.dispose()
  disposeLayers(scatterLayers)
})
floraTask.done('Water scene ready')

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
lakeOptions.foam = 0.34
lakeOptions.foamWidth = 1.05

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
        skyFill.color.set('#bfd4f2')
        skyFill.intensity = 0.56
      }
      if (bounceFill) {
        bounceFill.color.set('#ccb79b')
        bounceFill.intensity = 0.42
      }
      if (ambientFill) {
        ambientFill.color.set('#b8b6ad')
        ambientFill.intensity = 0.58
      }
      scene.environmentIntensity = 0.85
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
        skyFill.color.set('#a3b6cc')
        skyFill.intensity = 0.86
      }
      if (bounceFill) {
        bounceFill.color.set('#9fb0c4')
        bounceFill.intensity = 0.82
      }
      if (ambientFill) {
        ambientFill.color.set('#95a8be')
        ambientFill.intensity = 0.9
      }
      scene.environmentIntensity = 0.88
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
    lakeOptions.roughness = 0.1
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
        skyFill.color.set('#bfd4f2')
        skyFill.intensity = 0.55
      }
      if (bounceFill) {
        bounceFill.color.set('#ccb79b')
        bounceFill.intensity = 0.42
      }
      if (ambientFill) {
        ambientFill.color.set('#b8b6ad')
        ambientFill.intensity = 0.58
      }
      scene.environmentIntensity = 0.85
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
  lakeShoreField?.setOrigin(origin)
  const nearCoast = !planet || (surfaceControls?.distance ?? 0) < 3500
  floraScatter.object.visible = nearCoast
  floraGrass.object.visible = nearCoast
  if (nearCoast) {
    setTreeEnvironment({ sun })
    floraScatter.setOrigin(origin, floraFrame)
    floraGrass.setOrigin(origin, floraFrame)
  }

  let oceanOpacity = 1
  if (planet) {
    const oLen = Math.hypot(origin[0], origin[1], origin[2])
    if (oLen > 0) focusUp.set(origin[0] / oLen, origin[1] / oLen, origin[2] / oLen)
    skyFill?.position.copy(focusUp)
    bounceFill?.position.copy(focusUp).multiplyScalar(0.32).addScaledVector(sunDir, -0.95).normalize()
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
    boat.position.set(bw.surface[0], bw.surface[1], bw.surface[2]).addScaledVector(boatLocalUp, 0.16)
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
    boat.position.y = boatSurfaceY() + 0.18
  }

  const runPass =
    !!ui.prepass &&
    (!ui.measure || cost.run) &&
    (!planet || oceanOpacity > 0.005 || (surfaceControls?.distance ?? 0) < 3500)
  const beforePrepass = performance.now()
  if (runPass) prepass.update(renderer, scene)
  prepassMs = average(prepassMs, performance.now() - beforePrepass)
  loaderDismiss.beforeRender()
  renderer.render(scene, camera)
  loaderDismiss.afterRender()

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

/** Turns the noise rivers off, runs drainage on the patch, carves the rivers/lakes, rebuilds terrain & flora, and moors cleanly. */
async function runHydrology(): Promise<void> {
  hud.textContent = 'running hydrology…'
  world.set({ rivers: { enabled: false } })
  rivers.object.visible = false
  const region = { x: center[0] - 700, z: center[1] - 700, width: 1400, depth: 1400, cellSize: 3 }
  const hydrology = computeHydrology(world.height, region, {
    seaLevel: world.options.seaLevel,
    riverArea: 550_000,
    minWidth: 16,
    widthFactor: 18,
    minDepth: 2.8,
    fill: 0.68,
    bankFalloff: 2.2,
    smoothing: 4,
    minLakeArea: 2200,
    minLakeDepth: 0.9
  })
  activeHydrology = hydrology
  if (lakeShoreField) {
    const n = lakeShoreField.options.resolution
    const texel = lakeShoreField.texel
    const minX = lakeShoreField.minX
    const minZ = lakeShoreField.minZ
    const dist = new Float32Array(n * n)
    dist.fill(1e6)
    for (let j = 0; j < n; j++) {
      const z = minZ + (j + 0.5) * texel
      for (let i = 0; i < n; i++) {
        const x = minX + (i + 0.5) * texel
        if (hydrologyWaterAt(hydrology, x, z, hydroProbe).kind !== 'none') dist[j * n + i] = 0
      }
    }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const idx = j * n + i
        let d = dist[idx]
        if (d === 0) continue
        if (i > 0) d = Math.min(d, dist[idx - 1] + 1)
        if (j > 0) d = Math.min(d, dist[idx - n] + 1)
        if (i > 0 && j > 0) d = Math.min(d, dist[idx - n - 1] + Math.SQRT2)
        if (i + 1 < n && j > 0) d = Math.min(d, dist[idx - n + 1] + Math.SQRT2)
        dist[idx] = d
      }
    }
    for (let j = n - 1; j >= 0; j--) {
      for (let i = n - 1; i >= 0; i--) {
        const idx = j * n + i
        let d = dist[idx]
        if (d === 0) continue
        if (i + 1 < n) d = Math.min(d, dist[idx + 1] + 1)
        if (j + 1 < n) d = Math.min(d, dist[idx + n] + 1)
        if (i + 1 < n && j + 1 < n) d = Math.min(d, dist[idx + n + 1] + Math.SQRT2)
        if (i > 0 && j + 1 < n) d = Math.min(d, dist[idx + n - 1] + Math.SQRT2)
        dist[idx] = d
      }
    }
    lakeShoreField.data.fill(0)
    const shoreBand = 10.5
    for (let idx = 0; idx < n * n; idx++) {
      const w = Math.max(0, Math.min(1, 1 - (dist[idx] * texel) / shoreBand))
      lakeShoreField.data[idx * 4] = w ** 1.25
    }
    lakeShoreField.setOrigin(currentOrigin())
    lakeShoreField.decay(0, {}).update()
  }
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
    const cs = hydrology.grid.cellSize
    camera.updateMatrixWorld()
    const projVec = new THREE.Vector3()
    let bestX = 0
    let bestZ = 0
    let bestLevel = NaN
    let bestScore = -Infinity

    // Score visible foreground open-water centers across all lakes using 8-connected Chamfer Euclidean distance-to-shore
    // and line-of-sight clearance so the boat moors clearly in wide open water rather than a far ridge or shoreline pinch.
    const camLocalLx = center[0] + camera.position.dot(east)
    const camLocalLz = center[1] + camera.position.dot(south)
    const camH = h0 + camera.position.dot(up)
    for (const lake of hydrology.lakes) {
      const [c0, r0, bw, bh] = lake.bounds
      const shoreCells = new Float32Array(bw * bh)
      shoreCells.fill(1e6)
      for (let r = 0; r < bh; r++) {
        for (let c = 0; c < bw; c++) {
          const idx = r * bw + c
          if (!lake.mask[idx]) {
            shoreCells[idx] = 0
          } else if (r === 0 || c === 0 || r === bh - 1 || c === bw - 1) {
            shoreCells[idx] = 1
          }
        }
      }
      for (let r = 0; r < bh; r++) {
        for (let c = 0; c < bw; c++) {
          const idx = r * bw + c
          let d = shoreCells[idx]
          if (d === 0) continue
          if (c > 0) d = Math.min(d, shoreCells[idx - 1] + 1)
          if (r > 0) d = Math.min(d, shoreCells[idx - bw] + 1)
          if (c > 0 && r > 0) d = Math.min(d, shoreCells[idx - bw - 1] + Math.SQRT2)
          if (c + 1 < bw && r > 0) d = Math.min(d, shoreCells[idx - bw + 1] + Math.SQRT2)
          shoreCells[idx] = d
        }
      }
      for (let r = bh - 1; r >= 0; r--) {
        for (let c = bw - 1; c >= 0; c--) {
          const idx = r * bw + c
          let d = shoreCells[idx]
          if (d === 0) continue
          if (c + 1 < bw) d = Math.min(d, shoreCells[idx + 1] + 1)
          if (r + 1 < bh) d = Math.min(d, shoreCells[idx + bw] + 1)
          if (c + 1 < bw && r + 1 < bh) d = Math.min(d, shoreCells[idx + bw + 1] + Math.SQRT2)
          if (c > 0 && r + 1 < bh) d = Math.min(d, shoreCells[idx + bw - 1] + Math.SQRT2)
          shoreCells[idx] = d
        }
      }

      let lakeMaxDist = 0
      for (let i = 0; i < shoreCells.length; i++) {
        if (lake.mask[i] && shoreCells[i] > lakeMaxDist) lakeMaxDist = shoreCells[i]
      }
      if (lakeMaxDist * cs < 12) continue

      for (let r = 0; r < bh; r++) {
        for (let c = 0; c < bw; c++) {
          const idx = r * bw + c
          if (!lake.mask[idx]) continue
          const shoreMeters = shoreCells[idx] * cs
          if (shoreMeters < Math.min(18, lakeMaxDist * cs * 0.65)) continue
          const lx = hydrology.grid.x0 + (c0 + c) * cs
          const lz = hydrology.grid.z0 + (r0 + r) * cs
          const depth = lake.level - frame.height(lx, lz)
          if (depth < 0.25) continue
          const pLocal = local(lx - center[0], lake.level - h0, lz - center[1])
          projVec.copy(pLocal).project(camera)
          const camDist = Math.hypot(lx - camLocalLx, lz - camLocalLz)
          const sx = (projVec.x + 1) * 0.5
          const sy = (1 - projVec.y) * 0.5
          const inView = projVec.z > -1 && projVec.z < 1 && sx >= 0.16 && sx <= 0.84 && sy >= 0.34 && sy <= 0.72
          let clearSight = inView
          if (clearSight) {
            for (let s = 1; s <= 6; s++) {
              const t = s / 7
              const rayH = camH + (lake.level + 2 - camH) * t
              if (frame.height(camLocalLx + (lx - camLocalLx) * t, camLocalLz + (lz - camLocalLz) * t) > rayH) {
                clearSight = false
                break
              }
            }
          }
          const nearBonus = clearSight && camDist >= 55 && camDist <= 270 ? 20_000 : clearSight ? 8_000 : 0
          const distPenalty = Math.abs(camDist - 150) * 18
          const score = nearBonus + shoreMeters * 220 + depth * 12 - distPenalty
          if (score > bestScore) {
            bestScore = score
            bestX = lx
            bestZ = lz
            bestLevel = lake.level
          }
        }
      }
    }
    if (bestScore > -Infinity && Number.isFinite(bestLevel)) {
      const pos = local(bestX - center[0], 0, bestZ - center[1])
      activeLakeLevel = bestLevel - h0
      boat.position.set(pos.x, activeLakeLevel + 0.16, pos.z)
    }
  }
  Object.assign(window, { lakes })

  // Await full worker terrain rebuild before returning so no popped chunks or underwater trees remain.
  const deadline = performance.now() + 8000
  let stableFrames = 0
  while (performance.now() < deadline) {
    terrain.update(14)
    if (terrain.stats.queued === 0 && terrain.stats.building === 0) {
      stableFrames++
      if (stableFrames >= 4) break
    } else {
      stableFrames = 0
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }
  floraScatter.regenerate()
  floraScatter.update(14)
  floraGrass.setTerrain(floraGrassTerrain)
  floraGrass.update(14)
  floraTask.done('Water scene ready')
}
