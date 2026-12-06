import * as THREE from 'three/webgpu'
import { pass } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Sky, SolarSystem, Stars, moonPhaseName, skyRadiance } from 'threejs-sky'
import { classOf, createPanel } from '../../shared/panel'
import { createDemoWorld } from '../../shared/shared'
import { DEMO_GLOBE_ATMOSPHERE, DEMO_GLOBE_CLOUDS, globeDrop } from '../../shared/globe'

// threejs-sky sandbox: day/night, moon phases, stars, meteors, clouds and labelled altitude shells over
// hills, zoomable from ant scale out past the moon's apogee; plus the same star system from afar.
// Logarithmic depth preserves ant-to-apogee precision while keeping PassNode's depth24plus buffer aligned with Ocean's viewportDepthTexture on WebGPU.
const env = await createDemoWorld({
  omit: ['sky', 'props', 'vehicles'],
  seed: 7,
  depthBuffer: 'logarithmic',
  fov: 55,
  near: 0.5,
  far: 20000,
  minDistance: 0.02, // ant scale
  maxDistance: 2e9, // past the moon's apogee
  clearRadius: 35,
  terrain: {
    castShadow: true,
    receiveShadow: true,
    material: { detail: 1.65, detailScale: 1.8, detailDistance: 320, bump: 1.6, brightness: 1.15 }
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

const groundCamPos: [number, number, number] = [70, surfaceAt(70, 55) + 28, 55]
const groundTarget: [number, number, number] = [-90, surfaceAt(-90, -15) + 6, -15]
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
  shells: { enabled: true }
})
sky.follow(controls.target)
sky.update(0)
env.syncLighting(sky.sun, sky.state.sunDirection)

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

renderer.setAnimationLoop(() => {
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
    sky.update()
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
