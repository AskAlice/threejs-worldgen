import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  WFCModel,
  createSyntheticBuildingTileset,
  resolveDevTilesetUrl,
  type Vec3,
  type WFCModelOptions
} from 'threejs-wave-function-collapse'
import { createGlobePatchGeometry } from '../../shared/globe'
import { createEnvironment } from '../../shared/shared'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { FOOTPRINT_PRESETS, buildFootprintPreset, panels, type FootprintPreset } from '../shared/wfc.panel'

// threejs-wave-function-collapse sandbox: synthesizes a multi-storey building from ticket 41's real
// Blender tileset when available (via `?tileset=<url>`, `/assets/wfc/tileset.json`, or Vite dev `/@fs/`),
// falling back automatically to the built-in synthetic contract-compliant tileset (`?synthetic` forces synthetic).
const params = new URLSearchParams(location.search)
const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
const hasWebGPU = !params.has('webgl') && gpu !== undefined && (await gpu.requestAdapter().catch(() => null)) !== null
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  reversedDepthBuffer: hasWebGPU,
  forceWebGL: params.has('webgl') || !hasWebGPU
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.2, 350_000)
camera.position.set(28, 22, 30)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.target.set(0, 6, 0)
controls.maxDistance = 350_000
controls.update()

const env = createEnvironment(renderer, scene, camera, {
  flatPad: { radius: 42, falloff: 110, elevation: -0.06 },
  sunElevation: 34,
  sunAzimuth: 220
})
Object.assign(env.sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 160 })
env.sun.shadow.camera.updateProjectionMatrix()

// Clean paved lot pad transitioning into the spherical globe terrain + subtle grid helper at y = 0.
const groundMat = new THREE.MeshStandardNodeMaterial({ color: '#7a7f78', roughness: 0.94 })
const ground = new THREE.Mesh(
  createGlobePatchGeometry(54, 32, () => 0, { lift: 0, edgeDrop: 0.45, taperStart: 0.4 }),
  groundMat
)
ground.receiveShadow = true
scene.add(ground)

const gridHelper = new THREE.GridHelper(45, 15, '#444b48', '#606662')
gridHelper.position.y = 0.01
scene.add(gridHelper)

// Load ticket 41's real Blender tileset when present, with automatic synthetic fallback.
const fallbackManifest = createSyntheticBuildingTileset()
const tilesetParam = params.get('tileset')
const forceSynthetic = params.has('synthetic') || tilesetParam === 'synthetic'
const devTilesetUrl = resolveDevTilesetUrl()
const tilesetUrls: readonly string[] | null = forceSynthetic
  ? null
  : tilesetParam
    ? [tilesetParam]
    : devTilesetUrl
      ? ['/assets/wfc/tileset.json', devTilesetUrl]
      : ['/assets/wfc/tileset.json']

const fpParam = params.get('footprint') as FootprintPreset | null
let activePreset: FootprintPreset = fpParam && FOOTPRINT_PRESETS.includes(fpParam) ? fpParam : 'l-shape'
const seedParam = Number(params.get('seed'))
const initialSeed = Number.isInteger(seedParam) && seedParam > 0 ? seedParam : 7
const initialSize: Vec3 = [10, 5, 10]

const { model, usedFallback, loadedUrl } = await WFCModel.createWithFallback(tilesetUrls, fallbackManifest, {
  seed: initialSeed,
  size: initialSize,
  footprint: buildFootprintPreset(activePreset, initialSize)
})
scene.add(model.object)

const manifest = model.solver.compiled.manifest
const hud = document.getElementById('hud')!
const refreshHud = () => {
  const s = model.stats()
  const [nx, ny, nz] = model.options.size
  const sourceLabel = usedFallback
    ? `synthetic tileset (${manifest.tiles.length} base tiles → ${model.solver.compiled.protoCount} rotated)`
    : `${manifest.name} (real GLBs${loadedUrl?.includes('/@fs/') ? ' · dev' : ''} · ${manifest.tiles.length} base tiles → ${model.solver.compiled.protoCount} rotated)`
  hud.textContent = [
    `threejs-wave-function-collapse · ${sourceLabel}`,
    `grid ${nx}×${ny}×${nz} · footprint ${activePreset} · seed ${model.options.seed} · status ${s.status}`,
    `solve ${s.solveMs.toFixed(2)} ms · steps ${s.steps} · backtracks ${s.backtracks} · restarts ${s.restarts}`,
    `placements ${s.placements} · draw calls ${s.drawCalls} · instances ${s.instances}`
  ].join('\n')
}
refreshHud()

const applyPreset = (preset: FootprintPreset) => {
  activePreset = preset
  model.set({ footprint: buildFootprintPreset(preset, model.options.size) })
  refreshHud()
}

const spec = panels['threejs-wave-function-collapse'].WFCModel
const wfcClass = classOf(
  'WFCModel',
  {
    set: (partial: Partial<WFCModelOptions>) => {
      const nextSize = (partial.size ?? model.options.size) as Vec3
      const clampSize: Vec3 = [
        Math.max(3, Math.min(20, Math.round(nextSize[0]))),
        Math.max(2, Math.min(12, Math.round(nextSize[1]))),
        Math.max(3, Math.min(20, Math.round(nextSize[2])))
      ]
      model.set({
        ...partial,
        size: clampSize,
        footprint: buildFootprintPreset(activePreset, clampSize)
      })
      refreshHud()
    }
  },
  model.options,
  specOptions(spec)
)

const gui = createPanel([{ name: 'threejs-wave-function-collapse', classes: [wfcClass] }], {
  title: 'threejs-wave-function-collapse'
})
const sandboxFolder = gui.addFolder('Sandbox')
const sandboxState = {
  footprint: activePreset as string,
  reseed: () => {
    const nextSeed = model.options.seed + 1
    wfcClass.target.seed = nextSeed
    model.set({ seed: nextSeed })
    refreshHud()
  }
}
sandboxFolder.add(sandboxState, 'footprint', [...FOOTPRINT_PRESETS] as string[]).onChange((v: string) => {
  applyPreset(v as FootprintPreset)
})
sandboxFolder.add(sandboxState, 'reseed').name('Next seed')

document.querySelectorAll<HTMLAnchorElement>('#help a[data-fp]').forEach((a) => {
  a.addEventListener('click', () => {
    const fp = a.dataset.fp as FootprintPreset | undefined
    if (fp) applyPreset(fp)
  })
})
document.querySelector('#help a[data-action="reseed"]')?.addEventListener('click', () => {
  const nextSeed = model.options.seed + 1
  wfcClass.target.seed = nextSeed
  model.set({ seed: nextSeed })
  refreshHud()
})

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

addEventListener('beforeunload', () => {
  model.dispose()
  ground.geometry.dispose()
  groundMat.dispose()
  env.dispose()
  gui.destroy()
})

renderer.setAnimationLoop(() => {
  controls.update()
  model.update()
  env.follow(controls.target)
  env.render()
})
