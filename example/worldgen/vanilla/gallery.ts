import * as THREE from 'three/webgpu'
import GUI from 'three/addons/libs/lil-gui.module.min.js'
import { Grass } from 'threejs-grass'
import { Scatter, disposeLayers } from 'threejs-scatter'
import { bakeVegetationImpostors, createVegetationLayers, setTreeEnvironment } from 'threejs-trees'
import { addOptions } from '../../shared/options-gui'
import {
  afterFirstFrame,
  createDemoWorld,
  getDemoLoader,
  warmGrassAsync,
  warmRiversAsync,
  warmTerrainAsync,
  yieldToMain,
  yieldToPaint
} from '../../shared/shared'
import { exposeScatterForDebug } from '../../shared/demo-shot'
import {
  GALLERY_GRASS,
  GALLERY_OMIT,
  GALLERY_SCATTER,
  GALLERY_SKY,
  GALLERY_TERRAIN,
  GALLERY_VEGETATION,
  GALLERY_WATER,
  Gallery,
  bindGalleryPanel,
  createGalleryWorld,
  galleryFlora,
  paramSchema
} from '../shared/gallery-scene'

// threejs-worldgen gallery: every registered asset (props and vehicles) in a fuzzy-searchable list,
// filtered by category, kind and package, with its JSON parameters editable. Click the ground (or sea)
// to place the selected asset, snapped and seeded; "spawn" scatters the current matches around the view
// (omitting isolated road slabs unless explicitly searched/filtered). Use "Focus asset" (or F) for an
// unobstructed eye-level inspection view and "Overview" (or O) to step back. The gallery itself lives in
// gallery-scene.ts, shared with gallery-r3f.tsx.
const url = new URLSearchParams(location.search)
const seed = Number(url.get('seed') ?? 7)
const params = document.getElementById('params') as HTMLDivElement

const demoLoader = getDemoLoader()
const exhibitsTask = demoLoader.task('exhibits', 30, 'Waiting for world to place exhibits…')
const floraTask = demoLoader.task('flora', 25, 'Preparing surrounding flora…')

const { world, surfaceHeight, position, target } = createGalleryWorld(seed)
const env = await createDemoWorld({
  omit: GALLERY_OMIT,
  world,
  seed,
  toneMapping: THREE.AgXToneMapping,
  exposure: 1.0,
  near: 0.25,
  minDistance: 0.8,
  clearRadius: 130,
  loading: { taskId: 'world', weight: 45 },
  terrainWarmupMs: 250,
  terrain: GALLERY_TERRAIN,
  sky: GALLERY_SKY,
  water: GALLERY_WATER
})
const { renderer, scene } = env
const camera = env.camera as THREE.PerspectiveCamera
const controls = env.controls!
const terrain = env.terrain!
const sky = env.sky!
const ocean = env.ocean!
const rivers = env.rivers!
const frame = world.frame
camera.position.set(...position)
controls.target.set(...target)
controls.update()
env.follow(controls.target, 0)

const gallery = new Gallery(env, controls, seed, surfaceHeight, exhibitsTask)
let paramsGui: GUI | undefined
gallery.onSelect = (asset) => {
  paramsGui?.destroy()
  params.replaceChildren()
  if (Object.keys(asset.params).length) {
    paramsGui = new GUI({ container: params, width: 284, title: `${asset.name} parameters` })
    addOptions(paramsGui, gallery.overrides, () => {}, paramSchema(asset))
  } else paramsGui = undefined
}
bindGalleryPanel(gallery)
gallery.attachPointer(renderer.domElement)
addEventListener('beforeunload', () => env.dispose())

await gallery.start(url.get('focus'))

const flora = galleryFlora(gallery)
const floraLayers = await createVegetationLayers({
  ...GALLERY_VEGETATION,
  seed,
  onProgress: (done, total, detail) => floraTask.update((total > 0 ? done / total : 1) * 0.6, detail),
  density: flora.density
})
const floraScatter = await Scatter.createAsync({
  ...GALLERY_SCATTER,
  camera,
  frame,
  origin: frame.origin,
  terrain: world.height,
  layers: floraLayers,
  seed,
  warmupMs: 700,
  onProgress: (f, d) => floraTask.update(0.6 + f * 0.2, d)
})
scene.add(floraScatter.object)
exposeScatterForDebug(floraScatter)
// Far-tree impostors, baked after the first frame (`?impostors=0` turns them off; common 105).
if (url.get('impostors') !== '0')
  afterFirstFrame(async () => {
    if (await bakeVegetationImpostors(floraLayers, renderer)) floraScatter.set({ layers: floraLayers })
  })

const floraGrass = await Grass.create({
  ...GALLERY_GRASS,
  camera,
  renderer,
  frame,
  origin: frame.origin,
  terrain: flora.grassTerrain,
  sun: sky.sun,
  onProgress: (f, d) => floraTask.update(0.8 + f * 0.2, d),
  density: flora.grassDensity,
  sampleColor: flora.sampleColor
})
scene.add(floraGrass.object)
floraScatter.update(14)
await yieldToMain()
await warmTerrainAsync(terrain, 400)
await warmRiversAsync(rivers, 300)
await warmGrassAsync(floraGrass, 250, (f, d) => floraTask.update(0.9 + f * 0.1, d))
floraTask.done('Gallery ready')
gallery.refreshFloraMask = () => {
  floraScatter.regenerate()
  floraScatter.update(24)
  floraGrass.setTerrain(flora.grassTerrain)
  floraGrass.update(24)
}
addEventListener('beforeunload', () => {
  floraGrass.dispose()
  floraScatter.dispose()
  disposeLayers(floraLayers)
})

Object.assign(window, {
  env,
  world,
  terrain,
  sky,
  ocean,
  rivers,
  scene,
  camera,
  controls,
  gallery,
  registry: gallery.registry,
  placed: gallery.placed,
  entries: gallery.entries,
  focusAsset: (...args: Parameters<Gallery['focusAsset']>) => gallery.focusAsset(...args),
  frameOverview: (instant?: boolean) => gallery.frameOverview(instant)
})

let lastTick = performance.now()
let lastGalleryGrassSun: THREE.DirectionalLight | null = sky.sun
if (demoLoader.visible && !demoLoader.failed) {
  demoLoader.set(0.98, 'Compiling WebGPU shaders…')
  await yieldToPaint()
}

renderer.setAnimationLoop(() => {
  const now = performance.now()
  const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000))
  lastTick = now

  gallery.tick(dt)
  setTreeEnvironment({ sun: sky.sun })
  floraScatter.update()
  if (sky.sun !== lastGalleryGrassSun) {
    lastGalleryGrassSun = sky.sun
    floraGrass.set({ sun: sky.sun })
  }
  floraGrass.update()
  env.render()
})
