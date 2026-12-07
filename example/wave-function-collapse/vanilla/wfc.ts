import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import {
  WFCModel,
  createSyntheticBuildingTileset,
  type Vec3,
  type WFCModelOptions
} from 'threejs-wave-function-collapse'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { FOOTPRINT_PRESETS, buildFootprintPreset, panels, type FootprintPreset } from '../shared/wfc.panel'

// threejs-wave-function-collapse sandbox: synthesizes a multi-storey building from ticket 41's real
// Blender tileset when available (via `?tileset=<url>` or `/assets/wfc/tileset.json`),
// falling back automatically to the built-in synthetic contract-compliant tileset (`?synthetic` forces synthetic).
const params = new URLSearchParams(location.search)
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  forceWebGL: params.has('webgl')
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()
scene.background = new THREE.Color('#a7cbe8')
scene.fog = new THREE.Fog('#a7cbe8', 90, 260)

const pmrem = new THREE.PMREMGenerator(renderer)
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
scene.environmentIntensity = 0.5

const parseVec3Param = (raw: string | null): [number, number, number] | null => {
  if (!raw) return null
  const parts = raw.split(',').map(Number)
  return parts.length === 3 && parts.every(Number.isFinite) ? [parts[0], parts[1], parts[2]] : null
}
const camParam = parseVec3Param(params.get('cam'))
const targetParam = parseVec3Param(params.get('target'))

const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.2, 600)
camera.position.set(...(camParam ?? [28, 22, 30]))
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.target.set(...(targetParam ?? [0, 6, 0]))
controls.update()

const sun = new THREE.DirectionalLight('#fff2dc', 3.0)
sun.position.set(35, 52, 28)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.bias = -0.0005
sun.shadow.normalBias = 0.04
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 5, far: 150 })
const hemi = new THREE.HemisphereLight('#d4e6ff', '#6a6156', 1.1)
scene.add(sun, hemi)

// Clean paved lot ground plane + subtle grid helper at y = 0.
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(180, 180),
  new THREE.MeshStandardNodeMaterial({ color: '#7a7f78', roughness: 0.94 })
)
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)

const gridHelper = new THREE.GridHelper(90, 30, '#444b48', '#606662')
gridHelper.position.y = 0.01
scene.add(gridHelper)

// Load ticket 41's real Blender tileset when present, with automatic synthetic fallback.
const fallbackManifest = createSyntheticBuildingTileset()
const tilesetParam = params.get('tileset')
const forceSynthetic = params.has('synthetic') || tilesetParam === 'synthetic'
const tilesetUrls: readonly string[] | null = forceSynthetic
  ? null
  : tilesetParam
    ? [tilesetParam]
    : ['/assets/wfc/tileset.json']

const fpParam = params.get('footprint') as FootprintPreset | null
let activePreset: FootprintPreset = fpParam && FOOTPRINT_PRESETS.includes(fpParam) ? fpParam : 'l-shape'
const seedParam = Number(params.get('seed'))
const initialSeed = Number.isInteger(seedParam) && seedParam > 0 ? seedParam : 7
const initialCoherence = params.get('coherence') !== '0'
const initialVariant = params.get('variant') || 'auto'
const initialSize: Vec3 = [10, 5, 10]

/**
 * Build the sandbox footprint mask, ensuring `u-shape` wings are at least 3 cells wide when the grid
 * allows (`nx >= 9`) so every wing-end facade has a straight-wall bay for windows and entrances rather
 * than two adjacent blank outer corners.
 */
const buildSandboxFootprint = (preset: FootprintPreset, size: Vec3) => {
  if (preset !== 'u-shape' || size[0] < 9) return buildFootprintPreset(preset, size)
  const [nx, ny, nz] = size
  const padX = nx >= 5 ? 1 : 0
  const padZ = nz >= 5 ? 1 : 0
  const cells: (boolean | number)[] = new Array(nx * nz).fill(false)
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      if (x < padX || x >= nx - padX || z < padZ || z >= nz - padZ) continue
      const relX = (x - padX) / Math.max(1, nx - 2 * padX - 1)
      const relZ = (z - padZ) / Math.max(1, nz - 2 * padZ - 1)
      const inNotch = relX > 0.34 && relX < 0.66 && relZ > 0.45
      if (!inNotch) cells[x + z * nx] = ny
    }
  }
  return { width: nx, depth: nz, cells }
}

const { model, usedFallback } = await WFCModel.createWithFallback(
  tilesetUrls,
  fallbackManifest,
  {
    seed: initialSeed,
    size: initialSize,
    facadeCoherence: initialCoherence,
    materialVariant: initialVariant,
    footprint: buildSandboxFootprint(activePreset, initialSize)
  },
  { renderer }
)
scene.add(model.object)

const manifest = model.solver.compiled.manifest
const hud = document.getElementById('hud')!
const refreshHud = () => {
  const s = model.stats()
  const [nx, ny, nz] = model.options.size
  const sourceLabel = usedFallback
    ? `synthetic tileset (${manifest.tiles.length} base tiles → ${model.solver.compiled.protoCount} rotated)`
    : `${manifest.name} (real GLBs · ${manifest.tiles.length} base tiles → ${model.solver.compiled.protoCount} rotated)`
  hud.textContent = [
    `threejs-wave-function-collapse · ${sourceLabel}`,
    `grid ${nx}×${ny}×${nz} · footprint ${activePreset} · seed ${model.options.seed} · palette ${s.materialVariant} · status ${s.status}`,
    `solve ${s.solveMs.toFixed(2)} ms · steps ${s.steps} · backtracks ${s.backtracks} · restarts ${s.restarts}`,
    `placements ${s.placements} · draw calls ${s.drawCalls} · instances ${s.instances}`
  ].join('\n')
}
refreshHud()

const applyPreset = (preset: FootprintPreset) => {
  activePreset = preset
  model.set({ footprint: buildSandboxFootprint(preset, model.options.size) })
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
        footprint: buildSandboxFootprint(activePreset, clampSize)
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
  gui.destroy()
})

renderer.setAnimationLoop(() => {
  controls.update()
  model.update()
  renderer.render(scene, camera)
})
