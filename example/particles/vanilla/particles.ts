import * as THREE from 'three/webgpu'
import { pass } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { ParticleGrid, ParticleLighting, ParticleSystem } from 'threejs-particles'
import { Sky } from 'threejs-sky'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { createGroundMaterial } from '../../shared/shared'
import {
  BONFIRE_SKY,
  BONFIRE_VIEW,
  FLAMES,
  GRID,
  HAZE,
  SMOKE,
  SPARKS,
  configureBonfireSky,
  createBonfireScene,
  createFireLight,
  panels,
  updateFireLight
} from '../shared/particles.panel'

// threejs-particles sandbox: a grounded bonfire (charred logs, blackbody ember bed, stone ring, scorched PBR earth,
// dusk threejs-sky with PMREM IBL, shadowed noise-flickering firelight) and four GPU particle systems (premultiplied
// blackbody flames, lit volumetric smoke with a plume grid, spark streaks, rising heat haze). Every option of every
// system is in the panel (particles.panel.ts lists the few left out, and why), with share-by-URL.
const hud = document.getElementById('hud')
const params = new URLSearchParams(location.search)
const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, forceWebGL: params.has('webgl') })
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.AgXToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
document.body.appendChild(renderer.domElement)
await renderer.init()
const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend === true

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 2000)
camera.position.set(...BONFIRE_VIEW.position)
const controls = new OrbitControls(camera, renderer.domElement)
controls.target.set(...BONFIRE_VIEW.target)
controls.enableDamping = true

const sky = await Sky.create({ renderer, scene, camera, ...BONFIRE_SKY })
configureBonfireSky(sky, controls.target)

const bonfire = createBonfireScene(createGroundMaterial)
scene.add(bonfire.object)
const fireLight = createFireLight()
scene.add(fireLight)

const lighting = new ParticleLighting()
const grid = new ParticleGrid(GRID)
const haze = new ParticleSystem({ ...HAZE, lighting })
const flames = new ParticleSystem({ ...FLAMES, lighting })
const smoke = new ParticleSystem({ ...SMOKE, lighting, grid })
const sparks = new ParticleSystem({ ...SPARKS, lighting, grid })
haze.object.renderOrder = 1
smoke.object.renderOrder = 2
flames.object.renderOrder = 3
sparks.object.renderOrder = 4
scene.add(haze.object, smoke.object, flames.object, sparks.object)

const heat = grid.splat(flames, 0, (p) => p.temperature.sub(400).max(0).div(1200).mul(0.02)) // heat per second
const cell = grid.cellSize()
const density = grid.splat(smoke, 1, (p) =>
  p.size
    .mul(p.size)
    .mul(p.size)
    .mul(0.2 / (cell.x * cell.y * cell.z))
    .mul(p.t.oneMinus())
)

const pipeline = new THREE.RenderPipeline(renderer)
const color = pass(scene, camera).getTextureNode('output')
pipeline.outputNode = color.add(bloom(color, 0.22, 0.35, 1.35))

const spec = panels['threejs-particles']
createPanel(
  [
    {
      name: 'threejs-particles',
      classes: [
        classOf('flames', flames, flames.options, specOptions(spec.flames)),
        classOf('smoke', smoke, smoke.options, specOptions(spec.smoke)),
        classOf('sparks', sparks, sparks.options, specOptions(spec.sparks)),
        classOf('haze', haze, haze.options, specOptions(spec.haze)),
        classOf('grid', grid, grid.options, specOptions(spec.grid))
      ]
    }
  ],
  { title: 'threejs-particles' }
)

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})
Object.assign(window, { flames, smoke, sparks, haze, grid, sky, fireLight, bonfire, camera, controls, renderer, scene })

let last = performance.now(),
  fps = 60,
  t = 0
renderer.setAnimationLoop(() => {
  const now = performance.now()
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  t += dt
  fps = fps * 0.95 + (1 / Math.max(1e-3, dt)) * 0.05
  controls.update()
  bonfire.time.value = t % 1000
  updateFireLight(fireLight, t)
  sky.update(dt)
  lighting.fromScene(scene)
  // One batched submission: emit + update for each system, the splats (P2G), then the grid resolve.
  const nodes = [
    ...haze.prepare(renderer, dt, camera),
    ...flames.prepare(renderer, dt, camera),
    ...smoke.prepare(renderer, dt, camera),
    ...sparks.prepare(renderer, dt, camera)
  ]
  if (isWebGPU) {
    renderer.compute([...nodes, heat, density, ...grid.resolvePasses(dt)])
    smoke.sort(renderer)
  }
  pipeline.render()
  if (hud) {
    const slots = flames.capacity + smoke.capacity + sparks.capacity + haze.capacity
    hud.textContent = `${fps.toFixed(0)} fps · ${slots} particle slots`
  }
})
