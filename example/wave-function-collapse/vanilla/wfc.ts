import * as THREE from 'three/webgpu'
import {
  WFCModel,
  createSyntheticBuildingTileset,
  resolveDevTilesetUrl,
  type Vec3,
  type WFCModelOptions
} from 'threejs-wave-function-collapse'
import { createGlobePatchGeometry } from '../../shared/globe'
import { createDemoWorld } from '../../shared/shared'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { FOOTPRINT_PRESETS, buildFootprintPreset, panels, type FootprintPreset } from '../shared/wfc.panel'

// threejs-wave-function-collapse sandbox: synthesizes a multi-storey building from ticket 41's real
// Blender tileset when available (via `?tileset=<url>`, `/assets/wfc/tileset.json`, or Vite dev `/@fs/`),
// falling back automatically to the built-in synthetic contract-compliant tileset (`?synthetic` forces synthetic).
const params = new URLSearchParams(location.search)
const env = await createDemoWorld({
  omit: [],
  fov: 48,
  cameraPosition: [28, 22, 30],
  target: [0, 6, 0],
  exposure: 1,
  bloom: true,
  flatPad: { radius: 42, falloff: 110, elevation: -0.06 },
  clearRadius: 46,
  sky: { elevation: 34, azimuth: 220, shadowRange: 45, shadowDistance: 120 }
})
const { renderer, scene, camera } = env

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

addEventListener('beforeunload', () => {
  model.dispose()
  ground.geometry.dispose()
  groundMat.dispose()
  env.dispose()
  gui.destroy()
})

let lastTime = performance.now()
renderer.setAnimationLoop(() => {
  const now = performance.now()
  const dt = Math.min(0.1, (now - lastTime) / 1000)
  lastTime = now
  model.update()
  env.update(dt)
  env.render()
})
