import * as THREE from 'three/webgpu'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { pass } from 'three/tsl'
import { MPMSnowSurface, MPMSolver, ParticleSystem, SNOW_PRESETS } from 'threejs-particles'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { createDemoWorld } from '../../shared/shared'
import { panels } from '../shared/mpm-snow.panel'
import {
  SPINDRIFT,
  Walker,
  check,
  refreshSpindrift,
  snowScene,
  snowStage,
  spindriftLighting,
  type SceneName
} from '../shared/mpm-snow-scene'

// threejs-particles MPM snow sandbox (Stomakhin et al. 2013 snow on the MLS-MPM core), two scenes:
// - `?scene=footprints` (default): 0.35 m of fresh powder on rolling ground (Δx = 0.07 m, ~97k particles); a walker
//   (a boot-shaped sole of four capsules per foot) or a pair of wheels crosses it and leaves footprints or tracks.
// - `?scene=avalanche`: a 38° slope in a late-season gully, a 0.55 m pack of snow above a snow-covered runout (Δx =
//   0.2 m, ~88k particles). "release" collapses the weak layer under an irregular slab (its bed friction drops, the
//   snow around it holds): the slab breaks away at a jagged crown, runs out and piles as debris at the foot.
// The particles are hidden; MPMSnowSurface draws them as a lit snow cover that blends into static snow outside the
// simulated domain. `?check` instead runs a tiny snow scene on the GPU and the CPU reference and compares them.
const hud = document.getElementById('hud')!
const params = new URLSearchParams(location.search)
const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
const hasWebGPU = !params.has('webgl') && gpu !== undefined && (await gpu.requestAdapter().catch(() => null)) !== null
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false,
  reversedDepthBuffer: hasWebGPU,
  forceWebGL: params.has('webgl') || !hasWebGPU
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.AgXToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap // soft through `shadow.radius`
document.body.appendChild(renderer.domElement)
await renderer.init()

async function sandbox(name: SceneName) {
  const preset = params.get('preset')
  const { spec, config, surface: surfaceOptions, reset: lay, release: letGo, stats } = snowScene(name, preset)
  const span = [(spec.resolution[0] - 1) * spec.cellSize, (spec.resolution[2] - 1) * spec.cellSize]
  const cx = spec.origin[0] + span[0] / 2
  const cz = spec.origin[2] + span[1] / 2
  const cy = spec.ground(cx, cz)
  const domainTarget = new THREE.Vector3(cx, cy, cz)
  const reach = Math.max(span[0], span[1]) / 2 + 2

  const env = await createDemoWorld({
    omit: ['water', 'grass', 'props', 'vehicles'],
    renderer,
    near: 0.05,
    exposure: spec.exposure,
    cameraPosition: spec.camera,
    target: spec.target,
    flatPad: { radius: Math.max(85, spec.ring + 55), falloff: 160, elevation: cy - 6 },
    worldOptions: { climate: { poleTemperature: -10, equatorTemperature: 8, hadleyBelts: 0 } },
    clearCenter: [cx, cz],
    clearRadius: 165,
    weather: { snow: 0.95 },
    terrain: { castShadow: false },
    sky: {
      elevation: spec.sun[0],
      azimuth: spec.sun[1],
      shadowRange: reach,
      shadowDistance: 80,
      shadowMapSize: 2048,
      clouds: { coverage: 0.24 },
      lighting: { sunIntensity: 6.2, environmentIntensity: 0.38, lightDistance: 80 },
      fogDensity: 0.0016,
      skyFog: true
    }
  })
  const { scene } = env
  const camera = env.camera as THREE.PerspectiveCamera
  const controls = env.controls!
  if (env.sun) {
    env.sun.shadow.bias = -0.0015
    env.sun.shadow.normalBias = 0.06
    env.sun.shadow.radius = 3
  }
  env.follow(domainTarget)
  snowStage(renderer, scene, spec, camera, { skipEnvironment: true })

  // The solver: snow only, a terrain collider, hidden particles drawn as a snow surface.
  const mpm = new MPMSolver(renderer, { ...config, height: spec.ground })
  mpm.object.visible = false
  scene.add(mpm.object)
  const surface = new MPMSnowSurface(renderer, mpm, surfaceOptions)
  scene.add(surface.object)
  const spindrift =
    name === 'avalanche' ? new ParticleSystem({ ...SPINDRIFT, lighting: spindriftLighting(spec) }) : null
  if (spindrift) {
    spindrift.object.renderOrder = 2
    scene.add(spindrift.object)
  }

  const view = {
    preset: (preset && Object.hasOwn(SNOW_PRESETS, preset)
      ? preset
      : name === 'avalanche'
        ? 'packed'
        : 'powder') as string,
    walker: 'boots' as 'boots' | 'wheels',
    showWalker: true,
    showParticles: false,
    walkSpeed: 1.1,
    sink: 0.22,
    releaseFriction: 0.2
  }
  const walker = new Walker(spec)
  scene.add(walker.object)
  let walkStart = Infinity
  const reset = () => {
    lay(mpm)
    if (spindrift) {
      if (mpm.supported) spindrift.clear(renderer)
      spindrift.setSources(new Float32Array(0), 0)
    }
    walkStart = name === 'footprints' ? mpm.time + 0.6 : Infinity // let the cover settle first
  }
  const walk = () => {
    walkStart = mpm.time
  }
  const release = () => letGo(mpm, view.releaseFriction)
  reset()

  // Subtle HDR bloom: keeps diffuse sunlit snow below threshold while catching specular ice-grain glints.
  const pipeline = new THREE.RenderPipeline(renderer)
  const color = pass(scene, camera).getTextureNode('output')
  pipeline.outputNode = color.add(bloom(color, 0.14, 0.3, 2.5))

  const gui = createPanel(
    [
      {
        name: 'threejs-particles',
        classes: [
          classOf('MPMSolver', mpm, mpm.options, specOptions(panels['threejs-particles'].MPMSolver)),
          classOf('MPMSnowSurface', surface, surface.options, specOptions(panels['threejs-particles'].MPMSnowSurface))
        ]
      }
    ],
    { title: 'threejs-particles · MPM snow' }
  )
  const demo = gui.addFolder('demo')
  demo
    .add({ scene: name }, 'scene', ['footprints', 'avalanche'])
    .name('scene (reloads)')
    .onChange((s: string) => {
      location.search = `?scene=${s}`
    })
  demo
    .add(view, 'preset', Object.keys(SNOW_PRESETS))
    .name('snow preset (reloads)')
    .onChange((p: string) => {
      location.search = `?scene=${name}&preset=${p}`
    })
  demo
    .add(view, 'showParticles')
    .name('show particles')
    .onChange((v: boolean) => {
      mpm.object.visible = v
    })
  demo.add({ reset }, 'reset').name('reset the snow')
  if (name === 'footprints') {
    demo.add(view, 'walker', ['boots', 'wheels']).name('walker')
    demo.add(view, 'walkSpeed', 0.3, 3, 0.05).name('speed (m/s)')
    demo.add(view, 'sink', 0.05, 0.33, 0.01).name('sinks in (m)')
    demo.add(view, 'showWalker').name('show walker')
    demo.add({ walk }, 'walk').name('walk across')
  } else {
    demo.add(view, 'releaseFriction', 0, 1.2, 0.01).name('bed friction after release')
    demo.add({ release }, 'release').name('release the slab')
  }

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(innerWidth, innerHeight)
  })

  Object.assign(window, {
    mpm,
    surface,
    spindrift,
    camera,
    controls,
    renderer,
    scene,
    view,
    walk,
    release,
    reset,
    snowStats: () => stats(renderer, mpm, surface, walker),
    walkerPrints: walker.prints,
    groundAt: spec.ground
  })

  let last = performance.now(),
    lastRead = performance.now(),
    reading = false,
    fps = 60
  renderer.setAnimationLoop(() => {
    const now = performance.now()
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    fps = fps * 0.95 + (1 / Math.max(1e-3, dt)) * 0.05
    env.update(dt, domainTarget)
    const t = mpm.time - walkStart
    mpm.setColliders(name === 'footprints' && t >= 0 ? walker.colliders(t, view.walker, view.walkSpeed, view.sink) : [])
    walker.object.visible = view.showWalker && t >= 0 && walker.active
    const passes = [
      ...mpm.prepare(1 / 60), // fixed step: deterministic, and slow motion rather than instability when frames drop
      ...surface.prepare(),
      ...(spindrift ? spindrift.prepare(renderer, dt, camera) : [])
    ]
    if (passes.length) renderer.compute(passes)
    spindrift?.sort(renderer)
    if (spindrift && !reading && mpm.supported && mpm.time > 0.2 && now - lastRead > 150) {
      lastRead = now
      reading = true
      void refreshSpindrift(mpm, spindrift).finally(() => (reading = false))
    }
    pipeline.render()
    hud.textContent =
      `${fps.toFixed(0)} fps · ${mpm.count.toLocaleString()} snow particles · ${mpm.substeps} substeps · t ${mpm.time.toFixed(1)} s\n` +
      (name === 'footprints'
        ? `${view.walker === 'boots' ? 'footprints' : 'tracks'}: "walk across" in the panel; ?scene=avalanche for the slope`
        : `"release the slab" in the panel (bed friction ${mpm.options.friction.toFixed(2)})`)
  })
}

if (params.has('check')) hud.textContent = await check(renderer)
else await sandbox(params.get('scene') === 'avalanche' ? 'avalanche' : 'footprints')
