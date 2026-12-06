import * as THREE from 'three/webgpu'
import { PCFShadowFilter, float, min, mix, smoothstep } from 'three/tsl'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import GUI from 'three/addons/libs/lil-gui.module.min.js'
import { World, WorldTerrain } from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
import { propAssets } from 'threejs-props'
import { Sky } from 'threejs-sky'
import { vehicleAssets } from 'threejs-vehicles'
import { Ocean, Rivers } from 'threejs-water'
import {
  AssetRegistry,
  defaults,
  placeAsset,
  planSpawns,
  type AssetDef,
  type AssetFilter,
  type SpawnPlan
} from 'threejs-worldgen'
import { addOptions, type Choices, type Ranges } from '../../shared/options-gui'
import {
  DEMO_GLOBE_ATMOSPHERE,
  DEMO_GLOBE_CLOUDS,
  DEMO_GLOBE_PLANET_CENTER,
  DEMO_GLOBE_RADIUS,
  createGlobeWorld,
  globeDrop,
  setGlobeSkySun,
  syncGlobeTerrain,
  updateGlobeClipPlanes
} from '../../shared/globe'
import { keepAboveGround } from '../../shared/shared'

// threejs-worldgen gallery: every registered asset (props and vehicles) in a fuzzy-searchable list,
// filtered by category, kind and package, with its JSON parameters editable. Click the ground (or sea)
// to place the selected asset, snapped and seeded; "spawn" scatters the current matches around the view
// (omitting isolated road slabs unless explicitly searched/filtered). Use "Focus asset" (or F) for an
// unobstructed eye-level inspection view and "Overview" (or O) to step back.
const url = new URLSearchParams(location.search)
const seed = Number(url.get('seed') ?? 7)
const hud = document.getElementById('hud') as HTMLDivElement
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const search = $<HTMLInputElement>('search')
const results = $<HTMLDivElement>('results')
const params = $<HTMLDivElement>('params')
const category = $<HTMLSelectElement>('category')
const kind = $<HTMLSelectElement>('kind')
const packageOf = $<HTMLSelectElement>('package')
const actions = $<HTMLDivElement>('actions')

const camStyle = document.createElement('style')
camStyle.textContent =
  '#cam-actions{display:flex;gap:6px}' +
  '#cam-actions button{flex:1;padding:6px;background:#21262d;color:#e6edf3;border:1px solid #30363d;border-radius:4px;font:inherit;cursor:pointer}' +
  '#cam-actions button:hover:not(:disabled){border-color:#58a6ff}' +
  '#cam-actions button:disabled{opacity:.45;cursor:default}'
document.head.appendChild(camStyle)

const camActions = document.createElement('div')
camActions.id = 'cam-actions'
const focusBtn = document.createElement('button')
focusBtn.id = 'focus'
focusBtn.textContent = 'Focus asset'
focusBtn.title = 'Unobstructed eye-level inspect view for the selected or placed asset (F)'
const overviewBtn = document.createElement('button')
overviewBtn.id = 'overview'
overviewBtn.textContent = 'Overview'
overviewBtn.title = 'Return to the full gallery overview (O)'
camActions.append(focusBtn, overviewBtn)
actions.after(camActions)

const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
const webgpu = !url.has('webgl') && gpu !== undefined && (await gpu.requestAdapter()) !== null
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false,
  logarithmicDepthBuffer: webgpu,
  forceWebGL: !webgpu
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.AgXToneMapping
renderer.toneMappingExposure = 1.0
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.25, 350_000)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.minDistance = 0.8
controls.maxDistance = 350_000

const world = createGlobeWorld({ seed })
const frame = world.frame
const C: [number, number] = [0, 0]
const surfaceHeight = (x: number, z: number) => Math.max(world.height(x, z), world.options.seaLevel - globeDrop(x, z))
const cHeight = surfaceHeight(C[0], C[1])
camera.position.set(C[0] + 75, cHeight + 24, C[1] - 75)
controls.target.set(C[0], cHeight + 6, C[1])
controls.update()

const terrain = await WorldTerrain.create({
  world,
  camera,
  origin: world.frame.origin,
  viewDistance: 240_000,
  createWorker: () => new TerrainWorker(),
  receiveShadow: true,
  castShadow: true,
  keepAlive: 120,
  material: {
    detail: 1.35,
    detailScale: 1.4,
    detailDistance: 260,
    bump: 1.35
  }
})
scene.add(terrain.object)

const LIGHT_DISTANCE = 240
const sky = await Sky.create({
  renderer,
  scene,
  camera,
  world,
  clock: { date: '2026-06-21T12:00:00Z', dayLength: 1200, paused: true },
  observer: {
    frame: 'planet',
    planetCenter: DEMO_GLOBE_PLANET_CENTER,
    latitude: 90,
    longitude: 0
  },
  atmosphere: DEMO_GLOBE_ATMOSPHERE,
  lighting: {
    autoExposure: true,
    exposureKey: 0.38,
    exposureRange: [0.35, 3.2],
    fogDensity: 0.00022,
    shadows: true,
    lightDistance: LIGHT_DISTANCE,
    environmentIntensity: 0.62,
    sunIntensity: 3.5
  },
  clouds: { ...DEMO_GLOBE_CLOUDS, coverage: 0.25 }
})
setGlobeSkySun(sky, 34, 225)

let shadowRange = 110
configureSunShadows(sky.sun, shadowRange)
sky.follow(controls.target)
sky.update(0)
syncGlobeTerrain(terrain, world, sky.state.sunDirection)

const sunDirVec = new THREE.Vector3()
const camXVec = new THREE.Vector3()
const camYVec = new THREE.Vector3()
const WORLD_UP = new THREE.Vector3(0, 1, 0)
const ALT_UP = new THREE.Vector3(0, 0, 1)

snapSunShadow(sky.sun, controls.target, sky.state.sunDirection, LIGHT_DISTANCE)

const ocean = await Ocean.create({
  camera,
  renderer,
  world,
  sun: sky.sun,
  origin: world.frame.origin,
  environment: scene.environment,
  skyColor: '#8ab7de',
  horizonColor: '#d8e6f2',
  scatterColor: '#0b3247',
  waves: { amplitude: 0.28, choppiness: 0.55 }
})
const rivers = await Rivers.create({
  camera,
  renderer,
  world,
  sun: sky.sun,
  origin: world.frame.origin,
  environment: scene.environment,
  resolution: 64,
  maxDistance: 2400
})
scene.add(ocean.object, rivers.object)

interface PlacedEntry {
  plan: SpawnPlan
  object: THREE.Object3D
  asset: AssetDef
}

const registry = new AssetRegistry().register(...propAssets(), ...vehicleAssets())
const filter: AssetFilter = {}
const placed: SpawnPlan[] = []
const entries: PlacedEntry[] = []
let selected: AssetDef | undefined
let focused: PlacedEntry | undefined
let focusCycle = 0
let overrides: Record<string, unknown> = {}
let paramsGui: GUI | undefined

// Camera glide state; cancelled immediately if the user grabs the viewport.
const glide = {
  active: false,
  elapsed: 0,
  duration: 0.35,
  fromPos: new THREE.Vector3(),
  toPos: new THREE.Vector3(),
  fromTarget: new THREE.Vector3(),
  toTarget: new THREE.Vector3()
}
controls.addEventListener('start', () => {
  glide.active = false
})

const fill = (selectEl: HTMLSelectElement, values: string[]) => {
  for (const value of [...new Set(values)].sort()) selectEl.add(new Option(value, value))
  selectEl.onchange = () => {
    filter.category = category.value || undefined
    filter.surface = (kind.value || undefined) as AssetFilter['surface']
    filter.package = packageOf.value || undefined
    render()
  }
}
fill(
  category,
  registry.list().map((a) => a.category)
)
fill(kind, ['ground', 'water', 'underwater', 'air', 'shore'])
fill(
  packageOf,
  registry.list().map((a) => a.package)
)
search.oninput = () => render()
document.getElementById('scatter')?.addEventListener('click', () => void spawn())
document.getElementById('save')?.addEventListener('click', save)
document.getElementById('clear')?.addEventListener('click', clear)
focusBtn.onclick = () => void focusAsset()
overviewBtn.onclick = () => frameOverview()

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
  if (e.key === 'f' || e.key === 'F') void focusAsset()
  else if (e.key === 'o' || e.key === 'O') frameOverview()
})

addEventListener('beforeunload', () => {
  rivers.dispose()
  ocean.dispose()
  sky.dispose()
  terrain.dispose()
  controls.dispose()
})

/** Configures 4096² shadows with soft edge fade so the frustum border never shows a seam. */
function configureSunShadows(sun: THREE.DirectionalLight, range: number): void {
  sun.shadow.mapSize.set(4096, 4096)
  sun.shadow.radius = 2
  sun.shadow.bias = -0.00035
  sun.shadow.normalBias = 0.04
  Object.assign(sun.shadow.camera, {
    left: -range,
    right: range,
    top: range,
    bottom: -range,
    near: 1,
    far: 600
  })
  sun.shadow.camera.updateProjectionMatrix()
  const pcfFilter = PCFShadowFilter as unknown as (inputs: Record<string, unknown>) => THREE.Node<'float'>
  ;(sun.shadow as THREE.DirectionalLightShadow & { filterNode?: unknown }).filterNode = (inputs: {
    depthTexture: THREE.DepthTexture
    shadowCoord: THREE.Node
    shadow: THREE.DirectionalLightShadow
    depthLayer: number
  }) => {
    const pcf = pcfFilter(inputs)
    const coord = inputs.shadowCoord as unknown as {
      x: THREE.Node<'float'>
      y: THREE.Node<'float'>
    }
    const edgeX = min(coord.x, float(1).sub(coord.x))
    const edgeY = min(coord.y, float(1).sub(coord.y))
    const edgeFade = smoothstep(0.0, 0.12, min(edgeX, edgeY))
    return mix(float(1), pcf, edgeFade)
  }
}

/** Snaps the directional shadow frustum to light-space texel increments to eliminate shadow shimmer. */
function snapSunShadow(
  sun: THREE.DirectionalLight,
  target: THREE.Vector3,
  sunDirection: readonly [number, number, number],
  distance: number
): void {
  const cam = sun.shadow.camera
  const texel = (cam.right - cam.left) / sun.shadow.mapSize.x || 1
  sunDirVec.set(sunDirection[0], sunDirection[1], sunDirection[2]).normalize()
  const upRef = Math.abs(sunDirVec.y) > 0.99 ? ALT_UP : WORLD_UP
  camXVec.crossVectors(upRef, sunDirVec).normalize()
  camYVec.crossVectors(sunDirVec, camXVec)
  const tx = Math.round(target.dot(camXVec) / texel) * texel
  const ty = Math.round(target.dot(camYVec) / texel) * texel
  const tz = target.dot(sunDirVec)
  sun.target.position
    .set(0, 0, 0)
    .addScaledVector(camXVec, tx)
    .addScaledVector(camYVec, ty)
    .addScaledVector(sunDirVec, tz)
  sun.position.copy(sun.target.position).addScaledVector(sunDirVec, distance)
  sun.target.updateMatrixWorld()
  sun.updateMatrixWorld()
}

/** Steps shadow frustum extent across three discrete zoom bands with hysteresis so detail shots stay crisp. */
function syncShadowRange(sun: THREE.DirectionalLight, camDist: number): void {
  let next = shadowRange
  if (shadowRange === 110 && camDist < 50) next = camDist < 14 ? 24 : 55
  else if (shadowRange === 55) next = camDist > 58 ? 110 : camDist < 14 ? 24 : 55
  else if (shadowRange === 24 && camDist > 18) next = camDist > 58 ? 110 : 55
  if (next === shadowRange) return
  shadowRange = next
  Object.assign(sun.shadow.camera, { left: -next, right: next, top: next, bottom: -next })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = next <= 24 ? -0.00025 : -0.00035
  sun.shadow.normalBias = next <= 24 ? 0.025 : 0.04
  sun.shadow.radius = next <= 24 ? 1.5 : 2
}

/** Ensures solid asset meshes cast and receive crisp shadows while leaving additive FX/wakes unshadowed. */
function enableShadows(object: THREE.Object3D): void {
  object.traverse((node) => {
    if ((node as THREE.Mesh).isMesh && node.name !== 'vehicle-fx' && node.name !== 'vehicle-wakes') {
      node.castShadow = true
      node.receiveShadow = true
    }
  })
}

function addEntry(plan: SpawnPlan, object: THREE.Object3D, asset: AssetDef): PlacedEntry {
  object.position.set(plan.x, plan.y, plan.z)
  object.rotation.y = plan.yaw
  object.updateMatrixWorld(true)
  enableShadows(object)
  scene.add(object)
  placed.push(plan)
  const entry: PlacedEntry = { plan, object, asset }
  entries.push(entry)
  return entry
}

function render(): void {
  const found = registry.search(search.value.trim(), 80, filter)
  results.replaceChildren(
    ...found.map(({ asset }) => {
      const button = document.createElement('button')
      button.className = asset === selected ? 'on' : ''
      button.append(
        asset.name,
        Object.assign(document.createElement('small'), {
          textContent: `${asset.category} · ${asset.package} · ${asset.placement.surface}`
        })
      )
      button.onclick = () => select(asset)
      button.ondblclick = () => void focusAsset(asset)
      return button
    })
  )
  focusBtn.disabled = !selected && entries.length === 0
  const backend = webgpu ? 'WebGPU' : 'WebGL2'
  const inspectLabel = focused ? ` · inspecting ${focused.asset.name}` : ''
  hud.textContent =
    `${backend} · ${found.length}/${registry.list().length} assets · ${placed.length} placed${inspectLabel}` +
    (selected
      ? `\n${selected.name} selected: click ground to place · F / Focus asset`
      : '\nselect an asset to place · F / Focus asset · O / Overview')
}

function select(asset: AssetDef): void {
  selected = asset
  overrides = defaults(asset)
  paramsGui?.destroy()
  params.replaceChildren()
  const fields = Object.entries(asset.params)
  if (fields.length) {
    paramsGui = new GUI({ container: params, width: 284, title: `${asset.name} parameters` })
    const ranges: Ranges = {}
    const choices: Choices = {}
    for (const [key, p] of fields) {
      if (p.type === 'number') ranges[key] = [p.min, p.max, p.step]
      if (p.type === 'choice') choices[key] = p.options
    }
    addOptions(paramsGui, overrides, () => {}, { ranges, choices })
  } else paramsGui = undefined
  render()
}

async function place(x: number, z: number): Promise<void> {
  if (!selected) return
  const result = await placeAsset(registry, selected.id, world, frame, x, z, `${seed}:${placed.length}`, overrides)
  if (!result) {
    hud.textContent = `${selected.name} doesn't fit there: it needs ${selected.placement.surface}`
    return
  }
  focused = addEntry(result.plan, result.object, selected)
  render()
}

async function spawn(): Promise<void> {
  const query = search.value.trim()
  const matches = registry.search(query, 80, filter)
  const allowRoads =
    filter.category === 'road' ||
    /\broad\b/i.test(query) ||
    (query.length > 0 && matches.length > 0 && matches.every((m) => m.asset.category === 'road'))
  const ids = (allowRoads ? matches : matches.filter((m) => m.asset.category !== 'road')).map((m) => m.asset.id)
  if (!ids.length) return
  const plans = planSpawns(
    registry,
    world,
    frame,
    controls.target.x,
    controls.target.z,
    110,
    24,
    `${seed}:${placed.length}:spawn`,
    { ids }
  )
  for (const plan of plans) {
    const asset = registry.get(plan.id)
    if (!asset) continue
    const object = await registry.create(plan.id, plan.id === selected?.id ? overrides : {}, plan.seed)
    addEntry(plan, object, asset)
  }
  render()
}

function save(): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify({ seed: world.options.seed, assets: placed }, null, 2)], { type: 'application/json' })
  )
  a.download = `worldgen-gallery-${world.options.seed}.json`
  a.click()
  URL.revokeObjectURL(a.href)
}

function clear(): void {
  for (const entry of entries) entry.object.removeFromParent()
  entries.length = 0
  placed.length = 0
  focused = undefined
  focusCycle = 0
  render()
}

const probeSize = new THREE.Vector3()
const probeCenter = new THREE.Vector3()
const probeCam = new THREE.PerspectiveCamera(camera.fov, camera.aspect, camera.near, camera.far)
const probeVec = new THREE.Vector3()
const segDelta = new THREE.Vector3()
const segPoint = new THREE.Vector3()
const otherSphere = new THREE.Sphere()
const otherBox = new THREE.Box3()

/** Measures world bounds for an object, falling back to a minimal box at its plan position if empty. */
function measureBox(object: THREE.Object3D, fallback: { x: number; y: number; z: number }): THREE.Box3 {
  object.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(object)
  if (box.isEmpty() || !Number.isFinite(box.min.x)) {
    box.setFromCenterAndSize(new THREE.Vector3(fallback.x, fallback.y + 1, fallback.z), new THREE.Vector3(3, 2, 3))
  }
  return box
}

/** Checks that the sightline from camera to target stays clear of hills and other placed assets. */
function isSightlineClear(
  camPos: THREE.Vector3,
  target: THREE.Vector3,
  ignore?: THREE.Object3D
): { terrainClear: boolean; objectClear: boolean } {
  let terrainClear = true
  for (let i = 1; i <= 7; i++) {
    const t = i / 8
    const x = camPos.x + (target.x - camPos.x) * t
    const y = camPos.y + (target.y - camPos.y) * t
    const z = camPos.z + (target.z - camPos.z) * t
    if (y < surfaceHeight(x, z) + 0.55) {
      terrainClear = false
      break
    }
  }
  let objectClear = true
  segDelta.subVectors(target, camPos)
  const segLenSq = segDelta.lengthSq()
  if (segLenSq > 1e-4) {
    for (const other of entries) {
      if (other.object === ignore || other.asset.placement.surface === 'air') continue
      otherBox.setFromObject(other.object)
      if (otherBox.isEmpty()) continue
      otherBox.getBoundingSphere(otherSphere)
      const proj = segPoint.subVectors(otherSphere.center, camPos).dot(segDelta) / segLenSq
      if (proj <= 0.04 || proj >= 0.92) continue
      segPoint.copy(camPos).addScaledVector(segDelta, proj)
      if (segPoint.distanceTo(otherSphere.center) < otherSphere.radius * 0.88) {
        objectClear = false
        break
      }
    }
  }
  return { terrainClear, objectClear }
}

/** Scales camera distance along a view direction until all `points` fit inside NDC `[-limitX, limitX] × [-limitY, limitY]`. */
function fitPointsCamera(
  points: readonly THREE.Vector3[],
  target: THREE.Vector3,
  dirXZ: THREE.Vector3,
  initialDist: number,
  computeCamY: (dist: number) => number,
  limitX = 0.84,
  limitY = 0.84
): THREE.Vector3 {
  probeCam.fov = camera.fov
  probeCam.aspect = Math.max(0.5, innerWidth / Math.max(1, innerHeight))
  probeCam.near = camera.near
  probeCam.far = camera.far
  probeCam.updateProjectionMatrix()

  let dist = initialDist
  const camPos = new THREE.Vector3()
  for (let pass = 0; pass < 6; pass++) {
    camPos.set(target.x + dirXZ.x * dist, computeCamY(dist), target.z + dirXZ.z * dist)
    probeCam.position.copy(camPos)
    probeCam.lookAt(target)
    probeCam.updateMatrixWorld()
    probeCam.matrixWorldInverse.copy(probeCam.matrixWorld).invert()

    let worstScale = 0
    for (const pt of points) {
      probeVec.copy(pt).applyMatrix4(probeCam.matrixWorldInverse)
      if (probeVec.z > -0.5) {
        worstScale = Math.max(worstScale, 1.5)
        continue
      }
      probeVec.copy(pt).project(probeCam)
      worstScale = Math.max(worstScale, Math.abs(probeVec.x) / limitX, Math.abs(probeVec.y) / limitY)
    }
    if (worstScale <= 1) break
    dist *= Math.max(1.12, worstScale * 1.06)
  }
  camPos.set(target.x + dirXZ.x * dist, computeCamY(dist), target.z + dirXZ.z * dist)
  return camPos
}

function boxCorners(box: THREE.Box3): THREE.Vector3[] {
  return [
    new THREE.Vector3(box.min.x, box.min.y, box.min.z),
    new THREE.Vector3(box.min.x, box.min.y, box.max.z),
    new THREE.Vector3(box.min.x, box.max.y, box.min.z),
    new THREE.Vector3(box.min.x, box.max.y, box.max.z),
    new THREE.Vector3(box.max.x, box.min.y, box.min.z),
    new THREE.Vector3(box.max.x, box.min.y, box.max.z),
    new THREE.Vector3(box.max.x, box.max.y, box.min.z),
    new THREE.Vector3(box.max.x, box.max.y, box.max.z)
  ]
}

function moveCamera(pos: THREE.Vector3, target: THREE.Vector3, instant = false): void {
  const jumpDist = camera.position.distanceTo(pos)
  if (instant || jumpDist > 450) {
    glide.active = false
    camera.position.copy(pos)
    controls.target.copy(target)
    controls.update()
    syncShadowRange(sky.sun, camera.position.distanceTo(controls.target))
    sky.follow(controls.target)
    sky.update(0)
    snapSunShadow(sky.sun, controls.target, sky.state.sunDirection, LIGHT_DISTANCE)
    terrain.update()
    ocean.update(0)
    rivers.update(0)
    return
  }
  glide.fromPos.copy(camera.position)
  glide.toPos.copy(pos)
  glide.fromTarget.copy(controls.target)
  glide.toTarget.copy(target)
  glide.elapsed = 0
  glide.active = true
}

/** Clean default overview framing over the local surface gallery, sized so tall rockets never clip at top. */
function frameOverview(instant = false): void {
  focused = undefined
  const localSurface = entries.filter(
    (e) => e.asset.placement.surface !== 'air' && Math.hypot(e.plan.x - C[0], e.plan.z - C[1]) < 320
  )
  const pool = localSurface.length ? localSurface : entries.filter((e) => e.asset.placement.surface !== 'air')

  let cx = C[0]
  let cz = C[1]
  let maxTop = 12
  const topPoints: THREE.Vector3[] = []
  if (pool.length) {
    cx = pool.reduce((sum, e) => sum + e.plan.x, 0) / pool.length
    cz = pool.reduce((sum, e) => sum + e.plan.z, 0) / pool.length
    const baseY = surfaceHeight(cx, cz)
    maxTop = 0
    for (const e of pool) {
      const box = measureBox(e.object, e.plan)
      maxTop = Math.max(maxTop, box.max.y - baseY)
      if (box.max.y - box.min.y > 10) {
        topPoints.push(
          new THREE.Vector3(box.min.x, box.max.y, box.min.z),
          new THREE.Vector3(box.max.x, box.max.y, box.max.z),
          new THREE.Vector3((box.min.x + box.max.x) * 0.5, box.max.y, (box.min.z + box.max.z) * 0.5)
        )
      }
    }
  }
  const baseY = surfaceHeight(cx, cz)
  const target = new THREE.Vector3(cx, baseY + Math.min(24, Math.max(4, maxTop * 0.32)), cz)
  // Look from East-Northeast across the assets toward the coastal ocean bay and afternoon sun.
  const dirXZ = new THREE.Vector3(0.72, 0, -0.69).normalize()
  const pitchSlope = Math.tan(THREE.MathUtils.degToRad(9.5))
  const startDist = Math.max(82, Math.min(135, 72 + maxTop * 0.95))
  const camPos = fitPointsCamera(
    topPoints,
    target,
    dirXZ,
    startDist,
    (d) => Math.max(target.y + d * pitchSlope, surfaceHeight(target.x + dirXZ.x * d, target.z + dirXZ.z * d) + 4.5),
    1.15,
    0.82
  )
  moveCamera(camPos, target, instant)
  render()
}

/** Unobstructed eye-level 3/4 inspect camera around one placed asset. */
function frameAsset(entry: PlacedEntry, instant = false): void {
  focused = entry
  const box = measureBox(entry.object, entry.plan)
  box.getCenter(probeCenter)
  box.getSize(probeSize)

  const target = new THREE.Vector3(probeCenter.x, box.min.y + probeSize.y * 0.46, probeCenter.z)
  const fovV = THREE.MathUtils.degToRad(camera.fov)
  const tanV = Math.tan(fovV * 0.5)
  const tanH = tanV * Math.max(0.6, innerWidth / Math.max(1, innerHeight))
  const horizR = Math.hypot(probeSize.x, probeSize.z) * 0.5
  const dist = Math.max(3.2, (probeSize.y * 0.72) / tanV, (horizR * 1.35) / Math.min(tanV, tanH))

  const isAir = entry.asset.placement.surface === 'air'
  const eyeOffset = isAir
    ? probeSize.y * 0.35
    : probeSize.y <= 3.5
      ? Math.max(1.55, Math.min(2.1, probeSize.y * 0.75 + 0.55))
      : Math.min(9.5, Math.max(1.8, probeSize.y * 0.14))

  const baseAngle = entry.plan.yaw + 0.68
  const offsets = [0, 0.7, -0.7, 1.4, -1.4, 2.2, -2.2, Math.PI]
  const sunX = sky.state.sunDirection[0]
  const sunZ = sky.state.sunDirection[2]

  let bestScore = -Infinity
  const bestDir = new THREE.Vector3(Math.sin(baseAngle), 0, Math.cos(baseAngle))
  const candPos = new THREE.Vector3()

  for (const off of offsets) {
    const a = baseAngle + off
    const dx = Math.sin(a)
    const dz = Math.cos(a)
    const cx = target.x + dx * dist
    const cz = target.z + dz * dist
    const cy = isAir ? target.y + eyeOffset : Math.max(surfaceHeight(cx, cz) + 1.45, box.min.y + eyeOffset)
    candPos.set(cx, cy, cz)
    const clear = isSightlineClear(candPos, target, entry.object)
    // Prefer clear sightlines with front/side sun illumination (cam direction aligned with sun direction).
    const sunAlign = dx * sunX + dz * sunZ
    const score = (clear.terrainClear ? 100 : 0) + (clear.objectClear ? 50 : 0) + sunAlign * 4 - Math.abs(off) * 0.3
    if (score > bestScore) {
      bestScore = score
      bestDir.set(dx, 0, dz)
    }
  }

  const camPos = fitPointsCamera(boxCorners(box), target, bestDir, dist, (d) => {
    const cx = target.x + bestDir.x * d
    const cz = target.z + bestDir.z * d
    return isAir ? target.y + eyeOffset : Math.max(surfaceHeight(cx, cz) + 1.45, box.min.y + eyeOffset)
  })
  moveCamera(camPos, target, instant)
  render()
}

/** Focuses an instance of `asset` (or currently selected/placed assets), spawning one nearby if needed. */
async function focusAsset(asset = selected, instant = false): Promise<void> {
  if (asset) {
    const matching = entries.filter((e) => e.asset.id === asset.id)
    if (matching.length) {
      const idx = focused && focused.asset.id === asset.id ? (matching.indexOf(focused) + 1) % matching.length : 0
      frameAsset(matching[idx], instant)
      return
    }
    // No instance of this asset is placed yet: place one at the nearest plausible spot around focus.
    const cx = controls.target.x
    const cz = controls.target.z
    const direct = await placeAsset(registry, asset.id, world, frame, cx, cz, `${seed}:${placed.length}`, overrides)
    if (direct) {
      const entry = addEntry(direct.plan, direct.object, asset)
      frameAsset(entry, instant)
      return
    }
    for (const radius of [35, 140, 500, 1500, 3000, 6000]) {
      const plans = planSpawns(registry, world, frame, cx, cz, radius, 1, `${seed}:focus:${asset.id}`, {
        ids: [asset.id]
      })
      if (plans.length) {
        const plan = plans[0]
        const object = await registry.create(plan.id, overrides, plan.seed)
        const entry = addEntry(plan, object, asset)
        frameAsset(entry, instant)
        return
      }
    }
    hud.textContent = `no plausible ${asset.placement.surface} spot found nearby for ${asset.name}`
    return
  }

  const surfaceEntries = entries.filter((e) => e.asset.placement.surface !== 'air')
  const pool = surfaceEntries.length ? surfaceEntries : entries
  if (!pool.length) return
  const currentIdx = focused ? pool.indexOf(focused) : -1
  focusCycle = currentIdx >= 0 ? (currentIdx + 1) % pool.length : 0
  frameAsset(pool[focusCycle], instant)
}

// Click (not orbit-drag) the terrain or ocean surface to place the selected asset.
const raycaster = new THREE.Raycaster()
const pointer = new THREE.Vector2()
const seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -world.options.seaLevel)
const seaHit = new THREE.Vector3()
let down: [number, number] = [0, 0]
renderer.domElement.addEventListener('pointerdown', (e) => {
  down = [e.clientX, e.clientY]
})
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1)
  raycaster.setFromCamera(pointer, camera)
  const hit = raycaster.intersectObject(terrain.object, true)[0]
  if (raycaster.ray.intersectPlane(seaPlane, seaHit)) {
    const seaDist = raycaster.ray.origin.distanceTo(seaHit)
    if (
      world.height(seaHit.x, seaHit.z) < world.options.seaLevel - globeDrop(seaHit.x, seaHit.z) &&
      (!hit || seaDist < hit.distance)
    ) {
      void place(seaHit.x, seaHit.z)
      return
    }
  }
  if (hit) void place(hit.point.x, hit.point.z)
})

render()
await spawn()
const focusParam = url.get('focus')
if (focusParam) {
  const match = registry.get(focusParam) ?? registry.search(focusParam, 1)[0]?.asset
  if (match) {
    select(match)
    await focusAsset(match, true)
  } else frameOverview(true)
} else {
  frameOverview(true)
}

Object.assign(window, {
  world,
  terrain,
  sky,
  ocean,
  rivers,
  scene,
  camera,
  controls,
  registry,
  placed,
  entries,
  focusAsset,
  frameOverview
})

const horizonColor = new THREE.Color()
const skyColor = new THREE.Color()
let syncedEnv: THREE.Texture | null = scene.environment
let lastTick = performance.now()

renderer.setAnimationLoop(() => {
  const now = performance.now()
  const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000))
  lastTick = now

  if (glide.active) {
    glide.elapsed = Math.min(glide.duration, glide.elapsed + dt)
    const t = glide.elapsed / glide.duration
    const ease = 1 - (1 - t) ** 3
    camera.position.lerpVectors(glide.fromPos, glide.toPos, ease)
    controls.target.lerpVectors(glide.fromTarget, glide.toTarget, ease)
    if (t >= 1) glide.active = false
  }

  controls.update()
  keepAboveGround(camera, surfaceHeight, 1.2)
  updateGlobeClipPlanes(camera, DEMO_GLOBE_PLANET_CENTER, DEMO_GLOBE_RADIUS, 0.25)
  syncShadowRange(sky.sun, camera.position.distanceTo(controls.target))

  sky.follow(controls.target)
  sky.update(0)
  syncGlobeTerrain(terrain, world, sky.state.sunDirection)
  snapSunShadow(sky.sun, controls.target, sky.state.sunDirection, LIGHT_DISTANCE)

  const alt = Math.max(0, sky.state.altitude)
  ocean.object.visible = alt < 20_000
  rivers.object.visible = alt < 8_000

  if (scene.environment && scene.environment !== syncedEnv) {
    syncedEnv = scene.environment
    ocean.set({ environment: syncedEnv })
    rivers.set({ environment: syncedEnv })
  }
  if (sky.lighting) {
    const fc = sky.lighting.fogColor
    horizonColor.setRGB(fc[0], fc[1], fc[2])
    skyColor.copy(horizonColor).lerp(new THREE.Color('#275d9b'), 0.45)
    ocean.uniforms.horizonColor.value.copy(horizonColor)
    ocean.uniforms.skyColor.value.copy(skyColor)
    rivers.uniforms.horizonColor.value.copy(horizonColor)
    rivers.uniforms.skyColor.value.copy(skyColor)
  }

  terrain.update()
  ocean.update(dt)
  rivers.update(dt)
  renderer.render(scene, camera)
})
