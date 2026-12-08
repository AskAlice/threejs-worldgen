import * as THREE from 'three/webgpu'
import { pass } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { bakePlanetMapsAsync, createPlanetTextures, createSample } from 'threejs-biomes'
import { Sky, SolarSystem, Stars, moonPhaseName, skyRadiance } from 'threejs-sky'
import { classOf, createPanel } from '../../shared/panel'
import {
  createDemoWorld,
  getDemoLoader,
  warmTerrainAsync,
  yieldToMain,
  yieldToPaint
} from '../../shared/shared'
import { DEMO_GLOBE_ATMOSPHERE, DEMO_GLOBE_CLOUDS, createGlobeWorld, globeDrop } from '../../shared/globe'

// threejs-sky sandbox: day/night, moon phases, stars, meteors, clouds and labelled altitude shells over
// hills, zoomable from ant scale out past the moon's apogee; plus the same star system from afar.
// Logarithmic depth preserves ant-to-apogee precision while keeping PassNode's depth24plus buffer aligned with Ocean's viewportDepthTexture on WebGPU.
const skyWorld = createGlobeWorld({ seed: 7, seaLevel: 0, continents: { landBias: 0.04 } })
const skySeaAt = (x: number, z: number) => skyWorld.options.seaLevel - globeDrop(x, z)
const skyHeightAt = (x: number, z: number) => skyWorld.height(x, z)
const skySurfaceAt = (x: number, z: number) => Math.max(skySeaAt(x, z), skyHeightAt(x, z))

// Find a coastal bluff looking WNW over vegetated rolling slopes into an open ocean bay (daylight & sunset glint).
const skyProbe = createSample(8)
let groundCamPos: [number, number, number] = [70, skySurfaceAt(70, 55) + 28, 55]
let groundTarget: [number, number, number] = [-90, skySurfaceAt(-90, -15) + 6, -15]
{
  const dirX = -0.92
  const dirZ = -0.38
  let bestScore = -Infinity
  for (let x = -2400; x <= 2400; x += 120) {
    for (let z = -2400; z <= 2400; z += 120) {
      skyWorld.sample(x, z, skyProbe)
      const rel = skyProbe.elevation - skySeaAt(x, z)
      if (rel < 14 || rel > 48 || skyProbe.river > 0.02) continue
      const r50 = skyHeightAt(x + dirX * 50, z + dirZ * 50) - skySeaAt(x + dirX * 50, z + dirZ * 50)
      const r120 = skyHeightAt(x + dirX * 120, z + dirZ * 120) - skySeaAt(x + dirX * 120, z + dirZ * 120)
      const r220 = skyHeightAt(x + dirX * 220, z + dirZ * 220) - skySeaAt(x + dirX * 220, z + dirZ * 220)
      if (r50 < 4 || r50 >= rel - 1 || r120 < 1 || r220 > -2) continue
      let seaOk = true
      for (const d of [400, 700, 1100, 1600, 2200]) {
        if (skyHeightAt(x + dirX * d, z + dirZ * d) - skySeaAt(x + dirX * d, z + dirZ * d) > -4) {
          seaOk = false
          break
        }
      }
      if (!seaOk) continue
      const score = (rel - r120) * 0.25 - Math.hypot(x, z) * 0.005
      if (score > bestScore) {
        bestScore = score
        groundCamPos = [x, skySurfaceAt(x, z) + 15, z]
        groundTarget = [x + dirX * 260, skySeaAt(x + dirX * 260, z + dirZ * 260) + 6, z + dirZ * 260]
      }
    }
  }
}

const skyLoader = getDemoLoader()
const skyTask = skyLoader.task('sky', 35, 'Waiting to build atmosphere & clouds…')

const env = await createDemoWorld({
  omit: ['sky', 'props', 'vehicles'],
  seed: 7,
  world: skyWorld,
  loading: { taskId: 'world', weight: 65, autoDone: false },
  cameraPosition: groundCamPos,
  target: groundTarget,
  depthBuffer: 'logarithmic',
  fov: 55,
  near: 0.5,
  far: 20000,
  minDistance: 0.02, // ant scale
  maxDistance: 2e9, // past the moon's apogee
  clearCenter: [groundCamPos[0], groundCamPos[2]],
  clearRadius: 0,
  exclude: (x, z) => Math.hypot(x - groundCamPos[0], z - groundCamPos[2]) < 18,
  terrain: {
    buildBudget: 40,
    castShadow: false,
    receiveShadow: true,
    material: { detail: 1.65, detailScale: 1.8, detailDistance: 320, bump: 1.6, brightness: 1.15 }
  },
  trees: {
    maxDistance: 340,
    impostors: false,
    species: [
      {
        name: 'sagebrush',
        density: 0.45,
        group: 'shrub',
        spacing: 2.9,
        maxSlope: 0.82,
        cluster: { scale: 42, threshold: 0.36, strength: 0.72 }
      },
      {
        name: 'rabbitbrush',
        density: 0.35,
        group: 'shrub',
        spacing: 2.9,
        maxSlope: 0.82,
        cluster: { scale: 38, threshold: 0.4, strength: 0.7 }
      },
      {
        name: 'creosote',
        density: 0.24,
        group: 'shrub',
        spacing: 3.4,
        maxSlope: 0.8,
        cluster: { scale: 46, threshold: 0.44, strength: 0.68 }
      },
      {
        name: 'yucca',
        density: 0.22,
        group: 'shrub',
        spacing: 3.2,
        maxSlope: 0.8,
        cluster: { scale: 44, threshold: 0.45, strength: 0.7 }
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
        name: 'juniper',
        density: 0.28,
        group: 'aridWoodland',
        spacing: 7.5,
        maxSlope: 0.75,
        cluster: { scale: 72, threshold: 0.44, strength: 0.76 }
      },
      {
        name: 'pinyon',
        density: 0.25,
        group: 'aridWoodland',
        spacing: 8.0,
        maxSlope: 0.75,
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
        spacing: 11.0,
        maxSlope: 0.6,
        cluster: { scale: 95, threshold: 0.46, strength: 0.78 }
      },
      {
        name: 'oak',
        density: 0.26,
        group: 'broadleaf',
        spacing: 11.0,
        maxSlope: 0.65,
        cluster: { scale: 110, threshold: 0.42, strength: 0.8 }
      },
      {
        name: 'olive',
        density: 0.26,
        group: 'broadleaf',
        spacing: 11.0,
        maxSlope: 0.68,
        cluster: { scale: 85, threshold: 0.44, strength: 0.75 }
      },
      {
        name: 'spruce',
        density: 0.28,
        group: 'conifer',
        spacing: 10.5,
        maxSlope: 0.72,
        cluster: { scale: 120, threshold: 0.45, strength: 0.8 }
      },
      { name: 'boulder', density: 0.14 },
      { name: 'rock', density: 0.18 }
    ]
  },
  grass: {
    preset: 'utahSteppe',
    type: 'blades',
    detail: 'ambient',
    maxBladeHeight: 0.34,
    cameraClearance: 2.6,
    maxDistance: 130,
    lods: [
      { distance: 18, density: 1, segments: 3 },
      { distance: 45, density: 0.4, segments: 2 },
      { distance: 85, density: 0.16, segments: 1 },
      { distance: 130, density: 0.05, segments: 1 }
    ],
    minAltitude: -Infinity,
    frame: skyWorld.frame,
    origin: skyWorld.frame.origin
  },
  water: { ocean: true, rivers: true }
})
const { renderer, scene } = env
const camera = env.camera as THREE.PerspectiveCamera
const controls = env.controls!
const world = env.world!
const terrain = env.terrain!
const ocean = env.ocean!
const rivers = env.rivers

const heightAt = (x: number, z: number) => world.height(x, z)
const surfaceAt = (x: number, z: number) => Math.max(world.options.seaLevel - globeDrop(x, z), heightAt(x, z))

camera.position.set(...groundCamPos)
controls.target.set(...groundTarget)
controls.update()

const sky = await Sky.create({
  renderer,
  scene,
  camera,
  world,
  clock: { date: '2026-08-12T08:30:00Z', dayLength: 240 },
  observer: { latitude: 47, longitude: 8 },
  shootingStars: { rate: 40, shower: 120 },
  atmosphere: DEMO_GLOBE_ATMOSPHERE,
  lighting: { fogDensity: 0.00022, autoExposure: true, environmentIntensity: 0.65 },
  clouds: { ...DEMO_GLOBE_CLOUDS, coverage: 0.35 },
  shells: { enabled: true },
  onProgress: (f, d) => skyTask.update(f * 0.7, d)
})
sky.shells.object.visible = false
sky.follow(controls.target)
sky.update(0)
env.syncLighting(sky.sun, sky.state.sunDirection)
{
  const deadline = performance.now() + 4500
  while (env.terrain && env.terrain.stats.queued + env.terrain.stats.building > 0 && performance.now() < deadline) {
    env.terrain.update(14)
    skyTask.update(0.75, 'Streaming coastal sky terrain…')
    await yieldToMain()
  }
}
await warmTerrainAsync(env.terrain, 250, (f, d) => skyTask.update(0.75 + f * 0.15, d))
// One whole-planet bake feeds both the far terrain (past ~120 m/px) and the sky's ground fallback (past the
// streamed patch), so zooming out never drops to a flat colour and both show the same continents.
const planetMaps = createPlanetTextures(
  await bakePlanetMapsAsync(world, {
    width: 2048,
    height: 1024,
    budgetMs: 12,
    onProgress: (f, d) => skyTask.update(0.9 + f * 0.08, d)
  })
)
terrain.setPlanetMaps({ albedoMap: planetMaps.albedoMap, surfaceMaskMap: planetMaps.surfaceMaskMap })
sky.setGroundMap(planetMaps.albedoMap)
skyTask.done('Sky ready')

const skyFill = new THREE.HemisphereLight('#c4dcff', '#584e3e', 0.28)
scene.add(skyFill)

// ---- System scene: the same star system from afar ----
const systemScene = new THREE.Scene()
systemScene.add(new THREE.AmbientLight(0xffffff, 0.04))
const systemCamera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 1, 1e8)
systemCamera.position.set(0, 9e4, 2.4e5)
const systemControls = new OrbitControls(systemCamera, renderer.domElement)
systemControls.enableDamping = true
systemControls.enabled = false
const solar = new SolarSystem({ model: sky.system, exaggerateSizes: 300, origin: 'sun', scale: 1e-6 })
const deepSky = new Stars({ seed: 1, magnitudeLimit: 7.5 })
systemScene.add(solar.object, deepSky.object)

// ---- Post: bloom on the sun, the moon and meteors ----
const makePipeline = (s: THREE.Scene, c: THREE.Camera) => {
  const p = new THREE.RenderPipeline(renderer)
  const color = pass(s, c).getTextureNode('output')
  p.outputNode = color.add(bloom(color, 0.22, 0.4, 9.0))
  return p
}
const pipelines = { ground: makePipeline(scene, camera), system: makePipeline(systemScene, systemCamera) }

// ---- Panel: every Sky and SolarSystem option, grouped by package then class ----
const ui = { view: 'ground' as 'ground' | 'tenk' | 'karman' | 'orbit' | 'moon' | 'system', timeOfDay: 9 }
const gui = createPanel([
  {
    name: 'threejs-sky',
    classes: [
      classOf('Sky', sky, sky.settings, {
        skip: ['system', 'frame'],
        ranges: {
          seed: [1, 100, 1],
          latitude: [-89, 89, 0.5],
          longitude: [-180, 180, 0.5],
          timeScale: [0, 100_000, 1],
          dayLength: [0, 3600, 10],
          maxStep: [0, 1, 0.01],
          height: [10_000, 300_000, 1000],
          rayleighScaleHeight: [1000, 30_000, 100],
          mieScaleHeight: [200, 5000, 50],
          mie: [0, 4e-5, 1e-7],
          mieAbsorption: [0, 4e-6, 1e-8],
          mieG: [0, 0.99, 0.01],
          ozoneCenter: [0, 60_000, 500],
          ozoneWidth: [1000, 40_000, 500],
          density: [0, 4, 0.01],
          sunIntensity: [0, 60, 0.1],
          airglowBand: [0, 5, 0.05],
          steps: [1, 64, 1],
          lightSteps: [1, 16, 1],
          discIntensity: [0, 200, 1],
          discScale: [0.2, 20, 0.1],
          skyGlow: [0, 0.2, 0.001],
          magnitudeLimit: [2, 9, 0.1],
          darkSky: [1e-6, 1e-3, 1e-6],
          rate: [0, 600, 1],
          shower: [0, 2000, 10],
          minElevation: [0, 90, 1],
          fogDensity: [0, 0.005, 0.00005],
          environmentResolution: [16, 256, 16],
          exposureKey: [0.05, 1, 0.01],
          coverage: [0, 1, 0.01],
          amount: [0, 2, 0.01],
          featureSize: [1000, 100_000, 500],
          haze: [1000, 300_000, 1000],
          depth: [500, 8000, 100],
          opacity: [0, 1, 0.01],
          labelSize: [0.005, 0.1, 0.001]
        }
      }),
      classOf('SolarSystem', solar, solar.settings, {
        skip: ['system', 'origin', 'hidden'],
        ranges: {
          scale: [1e-7, 1e-5, 1e-7],
          exaggerateSizes: [1, 2000, 1],
          exaggerateStar: [1, 100, 1],
          apsisSize: [0.001, 0.03, 0.001],
          maxDistance: [1e5, 1e8, 1e5],
          segments: [8, 128, 8],
          orbitOpacity: [0, 1, 0.01]
        }
      })
    ]
  }
])
const sandbox = gui.addFolder('sandbox')
sandbox.add(ui, 'view', ['ground', 'tenk', 'karman', 'orbit', 'moon', 'system']).onChange(setView)
sandbox
  .add(ui, 'timeOfDay', 0, 24, 0.05)
  .name('time of day')
  .onChange((h: number) => sky.setTimeOfDay(h))

function setView(view: typeof ui.view) {
  controls.enabled = view !== 'system'
  systemControls.enabled = view === 'system'
  terrain.object.visible = view !== 'system' && view !== 'moon'
  ocean.object.visible = view === 'ground'
  if (rivers) rivers.object.visible = view === 'ground'
  if (env.scatter) env.scatter.object.visible = view === 'ground'
  if (env.grass) env.grass.object.visible = view === 'ground'
  sky.shells.object.visible = view !== 'ground'
  // From orbit the sky's average is mostly black space: use a fixed exposure there.
  sky.set({ lighting: { autoExposure: view === 'ground' || view === 'tenk' } })
  if (view !== 'ground' && view !== 'tenk') renderer.toneMappingExposure = 0.6
  // Ground: coastal WorldTerrain + Ocean. 4 km / 12 km: level flight to grade the atmosphere into space.
  // Orbit: 220 km up, the 120 km-radius planet, its limb and the shells. Moon: looking down from past the apogee shell.
  if (view === 'ground') {
    camera.position.set(...groundCamPos)
    controls.target.set(...groundTarget)
    return
  }
  const at = {
    tenk: [0, 4_000, 40, 4_000],
    karman: [0, 12_000, 40, 12_000],
    orbit: [0, 220_000, 100, 0],
    moon: [0, 1.4e9, 1e7, 0],
    system: null
  }[view]
  if (at) {
    camera.position.set(at[0], at[1], at[2])
    controls.target.set(0, at[3], 0)
  }
}

addEventListener('resize', () => {
  systemCamera.aspect = innerWidth / innerHeight
  systemCamera.updateProjectionMatrix()
})

const hud = document.getElementById('hud')!
let hudTimer = 0
Object.assign(window, {
  demo: {
    env,
    sky,
    solar,
    scene,
    camera,
    renderer,
    terrain,
    ocean,
    rivers,
    world,
    setView: (v: typeof ui.view) => {
      ui.view = v
      setView(v)
    }
  }
})
const km = (m: number) =>
  m < 1 ? `${(m * 100).toFixed(1)} cm` : m < 1000 ? `${m.toFixed(1)} m` : `${(m / 1000).toFixed(m < 1e5 ? 1 : 0)} km`

let dismissFrame = 0
const allowSkyAdaptiveDpr = !location.search.includes('shot=')
const pixelBudgetDpr = Math.max(1, Math.min(1.5, Math.sqrt(2_200_000 / Math.max(1, innerWidth * innerHeight))))
if (allowSkyAdaptiveDpr && renderer.getPixelRatio() > pixelBudgetDpr) {
  renderer.setPixelRatio(pixelBudgetDpr)
  renderer.setSize(innerWidth, innerHeight, false)
}
let dprFrames = 0
let dprLastTs = 0
let dprEmaMs = 16
let dprSlowStreak = 0
let dprLastStepTs = 0
if (skyLoader.visible && !skyLoader.failed) {
  skyLoader.set(0.98, 'Compiling WebGPU shaders…')
  await yieldToPaint()
}
renderer.setAnimationLoop(() => {
  if (skyLoader.visible && !skyLoader.failed) {
    if (dismissFrame === 0) skyLoader.set(0.98, 'Compiling WebGPU shaders…')
    dismissFrame++
  } else if (allowSkyAdaptiveDpr) {
    const now = performance.now()
    if (dprLastTs > 0) {
      const dtMs = Math.min(200, now - dprLastTs)
      dprEmaMs = dprEmaMs * 0.85 + dtMs * 0.15
      dprFrames++
      if (dprFrames > 20 && now - dprLastStepTs > 1200) {
        if (dprEmaMs > 31) dprSlowStreak++
        else dprSlowStreak = 0
        if (dprSlowStreak >= 15) {
          const curDpr = renderer.getPixelRatio()
          if (curDpr > 0.71) {
            const nextDpr = Math.max(0.7, Math.round(curDpr * 0.85 * 100) / 100)
            renderer.setPixelRatio(nextDpr)
            renderer.setSize(innerWidth, innerHeight, false)
          }
          dprSlowStreak = 0
          dprLastStepTs = now
        }
      }
    }
    dprLastTs = now
  }
  if (ui.view === 'system') {
    systemControls.update()
    sky.update() // keeps time running
    solar.update(sky.clock.time, systemCamera)
    pipelines.system.render()
  } else {
    controls.update()
    // Ant to apogee: clip planes from the height above the terrain/water under the camera.
    const above =
      ui.view === 'ground' ? camera.position.y - surfaceAt(camera.position.x, camera.position.z) : sky.state.altitude
    ;[camera.near, camera.far] = sky.clipPlanes(above)
    camera.updateProjectionMatrix()
    sky.shells.object.visible = ui.view !== 'ground' || sky.state.altitude > 600
    sky.update()
    // The ground-view haze would bury a zoomed-out target: keep it at most ~30 % fogged.
    if (scene.fog instanceof THREE.FogExp2)
      scene.fog.density = Math.min(scene.fog.density, 0.6 / camera.position.distanceTo(controls.target))
    if (ui.view === 'ground') {
      // Past 10-20 km the planet maps carry the sea on the terrain; the wave mesh would only alias.
      ocean.uniforms.opacity.value = 1 - THREE.MathUtils.smoothstep(sky.state.altitude, 10_000, 20_000)
      ocean.object.visible = ocean.uniforms.opacity.value > 0.005
    }
    env.syncLighting(sky.sun, sky.state.sunDirection)
    env.terrain?.update()
    skyFill.intensity = 0.28 * (1 - sky.state.night * 0.9)
    if (ui.view === 'ground' && sky.lighting) {
      const s = sky.state
      const zen = skyRadiance(sky.atmosphere, s.planetRadius, s.cameraToPlanet, s.up, s.sunDirection)
      const fog = sky.lighting.fogColor
      for (const w of [ocean?.uniforms, rivers?.uniforms]) {
        if (!w) continue
        w.skyColor.value.setRGB(Math.min(0.85, zen[0]), Math.min(0.9, zen[1]), Math.min(1.0, zen[2]))
        w.horizonColor.value.setRGB(Math.min(0.9, fog[0]), Math.min(0.92, fog[1]), Math.min(0.96, fog[2]))
      }
    }
    pipelines.ground.render()
  }
  if (skyLoader.visible && !skyLoader.failed && dismissFrame >= 2 && !skyLoader.hasPendingTasks()) {
    skyLoader.done()
  }
  if (performance.now() - hudTimer > 250) {
    hudTimer = performance.now()
    const s = sky.state
    hud.textContent = [
      sky.clock.date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
      `solar time ${s.solarTime.toFixed(2)} h   night ${s.night.toFixed(2)}`,
      `sun  el ${s.sunElevation.toFixed(1)}°  az ${s.sunAzimuth.toFixed(1)}°`,
      `moon el ${s.moonElevation.toFixed(1)}°  ${moonPhaseName(s.moonPhase)} (${(s.moonIllumination * 100).toFixed(0)}% lit)`,
      `${s.layer}, ${km(Math.max(0, s.altitude))} up (Kármán line ${km(sky.layers.karman)})   near ${km(camera.near)} far ${km(camera.far)}`,
      `cloud cover here ${(sky.cloudCover(camera.position.x, 0, camera.position.z) * 100).toFixed(0)}%   exposure ${sky.exposure.toFixed(2)}`
    ].join('\n')
  }
})
