import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { FluidSurface, MPMSolver } from 'threejs-particles'
import { createPanel, classOf, specOptions } from '../../shared/panel'
import { panels } from '../shared/mpm.panel'
import {
  JELLY_SURFACE,
  buildTerrain,
  check,
  jellyContactShadow,
  jellyScene,
  jellyShadowCaster,
  jellyStage,
  jellyStats
} from '../shared/mpm-scene'

// threejs-particles MPM sandbox: an MLS-MPM jelly block dropped onto biomes terrain, bouncing and settling.
// Drawn by default as a glossy, refractive crimson gelatin FluidSurface with threejs-sky IBL, PCF shadows, soft contact
// shadow and procedural PBR terrain (`showParticles` switches to raw lit sphere impostors). Every solver option is in
// the shared panel (mpm.panel.ts); the demo folder re-drops the block. `?block=46` drops 97k particles, `?drop=` sets
// the drop height, `?particles` starts in debug sphere view, `?check` runs the GPU vs CPU reference check.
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
renderer.toneMappingExposure = 0.95
document.body.appendChild(renderer.domElement)
await renderer.init()

if (params.has('check')) hud.textContent = await check(renderer)
else await sandbox()

async function sandbox() {
  const { world, DX, RES, span, origin, config, dropAt } = jellyScene()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 350_000)
  const cx0 = origin[0] + span / 2
  const cz0 = origin[2] + span / 2
  const stage = jellyStage(renderer, scene, [cx0, world.height(cx0, cz0), cz0], camera, world)
  scene.add(buildTerrain(world, origin, DX, RES[0], 60))

  const view = {
    block: Number(params.get('block') ?? 24),
    dropHeight: Number(params.get('drop') ?? 1),
    follow: false,
    showParticles: params.has('particles')
  }
  const mpm = new MPMSolver(renderer, { ...config, height: world.height })
  mpm.object.visible = view.showParticles && mpm.supported
  scene.add(mpm.object)

  const fluid = new FluidSurface(mpm, { ...JELLY_SURFACE, envMap: scene.environment })
  fluid.object.visible = !view.showParticles && mpm.supported
  scene.add(fluid.object)

  const shadowCaster = jellyShadowCaster(mpm)
  shadowCaster.object.visible = !view.showParticles && mpm.supported
  scene.add(shadowCaster.object)

  const contactShadow = jellyContactShadow(mpm, world)
  contactShadow.object.visible = mpm.supported
  scene.add(contactShadow.object)

  const center = () => dropAt(view.block, view.dropHeight)
  const drop = () => {
    mpm.clear()
    const half = (view.block * DX) / 4 // `block` particles per edge at Δx/2 spacing
    mpm.emit({ center: center(), size: [half, half, half] })
  }
  drop()

  const c0 = center(),
    edge = (view.block * DX) / 2
  camera.position.set(c0[0] + 2.1 * edge, c0[1] + 0.4 * edge, c0[2] + 2.4 * edge)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(c0[0], c0[1] - view.dropHeight - edge * 0.25, c0[2])
  controls.enableDamping = true
  controls.maxDistance = 350_000
  controls.update()

  const gui = createPanel(
    [
      {
        name: 'threejs-particles',
        classes: [classOf('MPMSolver', mpm, mpm.options, specOptions(panels['threejs-particles'].MPMSolver))]
      }
    ],
    { title: 'threejs-particles · MPM' }
  )
  const demo = gui.addFolder('demo')
  demo.add(view, 'block', 8, Math.round(Math.cbrt(mpm.capacity)), 1).name('block (particles per edge)')
  demo.add(view, 'dropHeight', 0, 8, 0.1).name('drop height (m)')
  demo.add(view, 'follow').name('domain follows camera target')
  demo.add(view, 'showParticles').name('show particles')
  demo.add({ drop }, 'drop').name('drop the block')

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(innerWidth, innerHeight)
  })
  Object.assign(window, {
    mpm,
    fluid,
    stage,
    shadowCaster,
    contactShadow,
    world,
    camera,
    controls,
    renderer,
    scene,
    view
  })

  const { stats, measure, hud: status } = jellyStats(mpm, world)
  let reading = false,
    lastRead = 0
  Object.assign(window, { mpmStats: stats })

  let last = performance.now(),
    fps = 60
  renderer.setAnimationLoop(() => {
    const now = performance.now()
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    fps = fps * 0.95 + (1 / Math.max(1e-3, dt)) * 0.05
    controls.update()
    if (view.follow) mpm.center(controls.target.x, controls.target.y, controls.target.z)
    mpm.step(1 / 60) // fixed step: deterministic, and slow motion rather than instability when frames drop

    const showRaw = view.showParticles && mpm.supported
    mpm.object.visible = showRaw
    fluid.object.visible = !view.showParticles && mpm.supported
    shadowCaster.object.visible = !view.showParticles && mpm.supported
    contactShadow.object.visible = mpm.supported
    shadowCaster.sync()
    contactShadow.sync()
    const o = mpm.options.origin
    const cx = o[0] + span / 2
    const cz = o[2] + span / 2
    stage.follow(cx, world.height(cx, cz), cz)

    if (fluid.object.visible) {
      fluid.lighting.fromScene(scene)
      fluid.setEnvironment(scene.environment)
      fluid.render(renderer, camera)
    }
    renderer.render(scene, camera)
    if (mpm.supported && !reading && now - lastRead > 2000) {
      lastRead = now
      reading = true
      void measure().finally(() => (reading = false))
    }
    hud.textContent = status(fps)
  })
}
