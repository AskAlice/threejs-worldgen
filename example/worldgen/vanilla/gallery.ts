import * as THREE from 'three/webgpu'
import GUI from 'three/addons/libs/lil-gui.module.min.js'
import { createSample } from 'threejs-biomes'
import { Grass, presets as grassPresets, type PresetName as GrassPresetName } from 'threejs-grass'
import { propAssets } from 'threejs-props'
import { Scatter, disposeLayers } from 'threejs-scatter'
import { createVegetationLayers, setTreeEnvironment, type VegetationSpecies } from 'threejs-trees'
import { vehicleAssets } from 'threejs-vehicles'
import {
  AssetRegistry,
  blenderAssets,
  defaults,
  placeAsset,
  planSpawns,
  type AssetDef,
  type AssetFilter,
  type SpawnPlan
} from 'threejs-worldgen'
import { addOptions, type Choices, type Ranges } from '../../shared/options-gui'
import { globeDrop } from '../../shared/globe'
import {
  createDemoWorld,
  getDemoLoader,
  keepAboveGround,
  warmGrassAsync,
  warmRiversAsync,
  warmTerrainAsync,
  yieldToMain,
  yieldToPaint
} from '../../shared/shared'
import { exposeScatterForDebug } from '../../shared/demo-shot'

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

const LIGHT_DISTANCE = 240
const demoLoader = getDemoLoader()
const exhibitsTask = demoLoader.task('exhibits', 30, 'Waiting for world to place exhibits…')
const floraTask = demoLoader.task('flora', 25, 'Preparing surrounding flora…')

const env = await createDemoWorld({
  omit: ['props', 'vehicles', 'trees', 'scatter', 'grass'],
  seed,
  depthBuffer: 'logarithmic',
  toneMapping: THREE.AgXToneMapping,
  exposure: 1.0,
  near: 0.25,
  minDistance: 0.8,
  clearRadius: 130,
  loading: { taskId: 'world', weight: 45 },
  terrainWarmupMs: 250,
  terrain: {
    buildBudget: 14,
    jobsPerWorker: 8,
    receiveShadow: true,
    castShadow: false,
    keepAlive: 120,
    material: {
      detail: 1.35,
      detailScale: 1.4,
      detailDistance: 260,
      bump: 1.35
    }
  },
  sky: {
    elevation: 34,
    azimuth: 225,
    shadowRange: 110,
    shadowDistance: LIGHT_DISTANCE,
    shadowMapSize: 2048,
    clock: { date: '2026-06-21T12:00:00Z', dayLength: 1200, paused: true },
    lighting: {
      autoExposure: true,
      exposureKey: 0.38,
      exposureRange: [0.35, 3.2],
      fogDensity: 0.00022,
      environmentIntensity: 0.62,
      sunIntensity: 3.5
    },
    clouds: { coverage: 0.25 },
    skyFog: true
  },
  water: { ocean: true, rivers: true, riverMaxDistance: 1200 }
})
const { renderer, scene } = env
const camera = env.camera as THREE.PerspectiveCamera
const controls = env.controls!
const world = env.world!
const terrain = env.terrain!
const sky = env.sky!
const ocean = env.ocean!
const rivers = env.rivers!
const frame = world.frame
const C: [number, number] = [0, 0]
const surfaceHeight = (x: number, z: number) => Math.max(world.height(x, z), world.options.seaLevel - globeDrop(x, z))
const cHeight = surfaceHeight(C[0], C[1])
camera.position.set(C[0] + 75, cHeight + 24, C[1] - 75)
controls.target.set(C[0], cHeight + 6, C[1])
controls.update()
env.follow(controls.target, 0)

let shadowRange = 110

interface PlacedEntry {
  plan: SpawnPlan
  object: THREE.Object3D
  asset: AssetDef
  radius: number
}

const registry = new AssetRegistry().register(...propAssets(), ...vehicleAssets(), ...blenderAssets())
const filter: AssetFilter = {}
const placed: SpawnPlan[] = []
const entries: PlacedEntry[] = []
let selected: AssetDef | undefined
let focused: PlacedEntry | undefined
let focusCycle = 0
let overrides: Record<string, unknown> = {}
let paramsGui: GUI | undefined
let refreshFloraMask: (() => void) | null = null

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

addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
  if (e.key === 'f' || e.key === 'F') void focusAsset()
  else if (e.key === 'o' || e.key === 'O') frameOverview()
})

addEventListener('beforeunload', () => env.dispose())

/** Steps shadow frustum extent across three discrete zoom bands with hysteresis so detail shots stay crisp. */
function syncShadowRange(camDist: number): void {
  let next = shadowRange
  if (shadowRange === 110 && camDist < 50) next = camDist < 14 ? 24 : 55
  else if (shadowRange === 55) next = camDist > 58 ? 110 : camDist < 14 ? 24 : 55
  else if (shadowRange === 24 && camDist > 18) next = camDist > 58 ? 110 : 55
  if (next === shadowRange) return
  shadowRange = next
  env.setShadowExtent(next)
  sky.sun.shadow.bias = next <= 24 ? -0.00025 : -0.00035
  sky.sun.shadow.normalBias = next <= 24 ? 0.025 : 0.04
  sky.sun.shadow.radius = next <= 24 ? 1.5 : 2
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

function horizontalRadius(box: THREE.Box3, asset: AssetDef): number {
  const sx = box.max.x - box.min.x
  const sz = box.max.z - box.min.z
  const measured = Math.hypot(sx, sz) * 0.5
  const minByCat =
    asset.category === 'building' || asset.category === 'structure' ? 6.5 : asset.category === 'vehicle' ? 3.8 : 1.4
  return Math.max(minByCat, Number.isFinite(measured) ? measured : minByCat)
}

function groundSlopeAt(x: number, z: number, step = 2.5): number {
  const hx = (world.height(x + step, z) - world.height(x - step, z)) / (2 * step)
  const hz = (world.height(x, z + step) - world.height(x, z - step)) / (2 * step)
  return Math.hypot(hx, hz)
}

function addEntry(plan: SpawnPlan, object: THREE.Object3D, asset: AssetDef): PlacedEntry {
  object.position.set(plan.x, plan.y, plan.z)
  object.rotation.y = plan.yaw
  object.updateMatrixWorld(true)
  enableShadows(object)
  scene.add(object)
  const box = measureBox(object, plan)
  const radius = horizontalRadius(box, asset)
  placed.push(plan)
  const entry: PlacedEntry = { plan, object, asset, radius }
  entries.push(entry)
  return entry
}

function render(): void {
  const found = registry.search(search.value.trim(), 120, filter)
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
  const backend = env.isWebGPU ? 'WebGPU' : 'WebGL2'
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
  refreshFloraMask?.()
  render()
}

function overlapsExisting(
  x: number,
  z: number,
  candidateRadius: number,
  surface: AssetDef['placement']['surface']
): boolean {
  if (surface === 'air') return false
  for (const e of entries) {
    if (e.asset.placement.surface === 'air') continue
    const minGap = e.radius + candidateRadius + 4.0
    if (Math.hypot(x - e.plan.x, z - e.plan.z) < minGap) return true
  }
  return false
}

async function spawn(): Promise<void> {
  const query = search.value.trim()
  const matches = registry.search(query, 120, filter)
  const allowRoads =
    filter.category === 'road' ||
    /\broad\b/i.test(query) ||
    (query.length > 0 && matches.length > 0 && matches.every((m) => m.asset.category === 'road'))
  const ids = (allowRoads ? matches : matches.filter((m) => m.asset.category !== 'road')).map((m) => m.asset.id)
  if (!ids.length) return
  const targetAdd = entries.length === 0 ? 14 : 6
  const plans = planSpawns(
    registry,
    world,
    frame,
    controls.target.x,
    controls.target.z,
    105,
    96,
    `${seed}:${placed.length}:spawn`,
    { ids }
  )
  let added = 0
  let sliceStart = performance.now()
  for (const plan of plans) {
    if (added >= targetAdd) break
    const asset = registry.get(plan.id)
    if (!asset) continue
    const isLarge = asset.category === 'building' || asset.category === 'structure'
    const isVehicle = asset.category === 'vehicle'
    if (asset.placement.surface !== 'air') {
      const slope = groundSlopeAt(plan.x, plan.z, isLarge ? 4 : 2)
      if (isLarge && slope > 0.16) continue
      if (isVehicle && slope > 0.24) continue
      const estRadius = isLarge ? 10.5 : isVehicle ? 5.5 : 2.2
      if (overlapsExisting(plan.x, plan.z, estRadius, asset.placement.surface)) continue
    }
    const object = await registry.create(plan.id, plan.id === selected?.id ? overrides : {}, plan.seed)
    object.position.set(plan.x, plan.y, plan.z)
    object.rotation.y = plan.yaw
    object.updateMatrixWorld(true)
    const measuredR = horizontalRadius(measureBox(object, plan), asset)
    if (overlapsExisting(plan.x, plan.z, measuredR, asset.placement.surface)) continue
    addEntry(plan, object, asset)
    added++
    if (demoLoader.visible) {
      exhibitsTask.update(Math.min(0.95, added / Math.max(1, targetAdd)), `Placing ${asset.id} (${added}/${targetAdd})…`)
    }
    if (performance.now() - sliceStart >= 12) {
      await yieldToMain()
      sliceStart = performance.now()
    }
  }
  refreshFloraMask?.()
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
  refreshFloraMask?.()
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
    syncShadowRange(camera.position.distanceTo(controls.target))
    env.follow(controls.target, 0)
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
exhibitsTask.done('Exhibits placed')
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

// Coastal Plains & Utah scatter + footprint-masked universal ambient grass around placed gallery assets.
const GALLERY_SPECIES: VegetationSpecies[] = [
  {
    name: 'sagebrush',
    density: 0.42,
    group: 'shrub',
    spacing: 3.0,
    maxSlope: 0.82,
    cluster: { scale: 42, threshold: 0.38, strength: 0.72 }
  },
  {
    name: 'rabbitbrush',
    density: 0.34,
    group: 'shrub',
    spacing: 3.0,
    maxSlope: 0.82,
    cluster: { scale: 38, threshold: 0.4, strength: 0.7 }
  },
  {
    name: 'creosote',
    density: 0.22,
    group: 'shrub',
    spacing: 3.4,
    maxSlope: 0.8,
    cluster: { scale: 46, threshold: 0.44, strength: 0.68 }
  },
  {
    name: 'yucca',
    density: 0.2,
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
    name: 'fern',
    density: 0.28,
    group: 'understory',
    spacing: 2.2,
    maxSlope: 0.8,
    cluster: { scale: 26, threshold: 0.44, strength: 0.7 }
  },
  {
    name: 'juniper',
    density: 0.26,
    group: 'aridWoodland',
    spacing: 7.5,
    maxSlope: 0.74,
    cluster: { scale: 72, threshold: 0.44, strength: 0.76 }
  },
  {
    name: 'pinyon',
    density: 0.24,
    group: 'aridWoodland',
    spacing: 8.0,
    maxSlope: 0.74,
    cluster: { scale: 78, threshold: 0.46, strength: 0.76 }
  },
  {
    name: 'scrubOak',
    density: 0.26,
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
    density: 0.24,
    group: 'broadleaf',
    spacing: 11.5,
    maxSlope: 0.65,
    cluster: { scale: 105, threshold: 0.44, strength: 0.76 }
  },
  { name: 'boulder', density: 0.12 },
  { name: 'rock', density: 0.18 }
]
const SMALL_GALLERY_FLORA = /^(sagebrush|rabbitbrush|creosote|yucca|savannahGrass|bunchgrass|fern|boulder|rock)$/
const floraSample = createSample(8)
const floraCheckSample = createSample(8)
let lastFloraX = NaN
let lastFloraZ = NaN
const sampleRaw = (lx: number, lz: number, out: typeof floraSample) => {
  const bp = frame.basePoint(lx, lz)
  world.sampleAt(bp[0], bp[1], bp[2], out)
  return out
}
const sampleFloraCached = (lx: number, lz: number) => {
  if (lx === lastFloraX && lz === lastFloraZ) return floraSample
  lastFloraX = lx
  lastFloraZ = lz
  return sampleRaw(lx, lz, floraSample)
}
const isNearPlacedAsset = (x: number, z: number, pad: number): boolean => {
  for (const e of entries) {
    if (e.asset.placement.surface === 'air') continue
    const r = e.radius + pad
    if (Math.hypot(x - e.plan.x, z - e.plan.z) < r) return true
  }
  return false
}
const isNearWaterGallery = (lx: number, lz: number, margin: number): boolean => {
  const seaElev = world.options.seaLevel
  for (const [dx, dz] of [
    [0, 0],
    [margin, 0],
    [-margin, 0],
    [0, margin],
    [0, -margin]
  ]) {
    const s = dx === 0 && dz === 0 ? sampleFloraCached(lx, lz) : sampleRaw(lx + dx, lz + dz, floraCheckSample)
    if (s.elevation < seaElev + 0.85) return true
    if (!Number.isNaN(s.waterLevel) && s.elevation <= s.waterLevel + 0.6) return true
    if (s.river > 0.012) return true
  }
  return false
}

const floraLayers = await createVegetationLayers({
  species: GALLERY_SPECIES,
  variants: 1,
  seed,
  simplifiedDetail: 0.25,
  castShadow: true,
  renderer: url.has('impostors') ? renderer : null,
  lodDistances: [45, 115, 240],
  impostor: { mode: 'octahedral', frames: 4, size: 128, hemisphere: true, alphaTest: 0.5 },
  onProgress: (done, total, detail) => floraTask.update((total > 0 ? done / total : 1) * 0.6, detail),
  density: (name, x, z) => {
    const isSmall = SMALL_GALLERY_FLORA.test(name)
    if (isNearPlacedAsset(x, z, isSmall ? 3.2 : 8.5)) return 0
    if (!isSmall && Math.hypot(x - camera.position.x, z - camera.position.z) < 22) return 0
    if (isNearWaterGallery(x, z, isSmall ? 1.5 : 4.5)) return 0
    const s = sampleFloraCached(x, z)
    const aboveSea = s.elevation - world.options.seaLevel
    if (aboveSea < (isSmall ? 0.9 : 2.2)) return 0
    if (s.temperature < world.options.ground.snowTemperature) return 0
    let w = 0
    for (let k = 0; k < s.count; k++) {
      const b = world.options.biomes[s.biomes[k]]
      const entry = b?.scatter.find((e) => e.species === name)
      if (entry) w += s.weights[k] * entry.probability
    }
    if (w > 0) return Math.min(1, w * (isSmall ? 1.3 : 0.85))
    const shoreFactor = THREE.MathUtils.smoothstep(aboveSea, 1.0, 3.2)
    if (name === 'sagebrush' || name === 'bunchgrass' || name === 'savannahGrass') return 0.32 * shoreFactor
    if (name === 'rabbitbrush' || name === 'creosote' || name === 'yucca') return 0.2 * shoreFactor
    if (name === 'juniper' || name === 'pinyon' || name === 'scrubOak')
      return 0.14 * THREE.MathUtils.smoothstep(aboveSea, 2.5, 9.0)
    return 0
  }
})
const floraScatter = await Scatter.createAsync({
  camera,
  frame,
  origin: frame.origin,
  terrain: world.height,
  layers: floraLayers,
  seed,
  maxDistance: 190,
  buildBudget: 2,
  warmupMs: 700,
  onProgress: (f, d) => floraTask.update(0.6 + f * 0.2, d)
})
scene.add(floraScatter.object)
exposeScatterForDebug(floraScatter)

const biomeTintTable = new Float32Array(world.options.biomes.length * 3)
{
  const baseStyle = grassPresets.utahSteppe
  const bc0 = new THREE.Color(baseStyle.baseColor)
  const bc1 = new THREE.Color(baseStyle.tipColor)
  const bm = [bc0.r * 0.45 + bc1.r * 0.55, bc0.g * 0.45 + bc1.g * 0.55, bc0.b * 0.45 + bc1.b * 0.55]
  const tc0 = new THREE.Color()
  const tc1 = new THREE.Color()
  const gc = new THREE.Color()
  for (let i = 0; i < world.options.biomes.length; i++) {
    const b = world.options.biomes[i]
    const pName = (b.grass.preset && b.grass.preset in grassPresets ? b.grass.preset : 'utahSteppe') as GrassPresetName
    const st = grassPresets[pName]
    tc0.set(st.baseColor)
    tc1.set(st.tipColor)
    gc.set(b.groundTint)
    const tr = (tc0.r * 0.45 + tc1.r * 0.55) * 0.72 + bm[0] * gc.r * 1.25 * 0.28
    const tg = (tc0.g * 0.45 + tc1.g * 0.55) * 0.72 + bm[1] * gc.g * 1.25 * 0.28
    const tb = (tc0.b * 0.45 + tc1.b * 0.55) * 0.72 + bm[2] * gc.b * 1.25 * 0.28
    biomeTintTable[i * 3] = Math.min(1.45, Math.max(0.85, (tr + 0.04) / (bm[0] + 0.04)))
    biomeTintTable[i * 3 + 1] = Math.min(1.45, Math.max(0.85, (tg + 0.04) / (bm[1] + 0.04)))
    biomeTintTable[i * 3 + 2] = Math.min(1.45, Math.max(0.85, (tb + 0.04) / (bm[2] + 0.04)))
  }
}
const grassColorOut: [number, number, number] = [1, 1, 1]
const grassTerrain = (x: number, z: number): number => {
  if (isNearPlacedAsset(x, z, 2.0)) return NaN
  const s = sampleFloraCached(x, z)
  if (s.elevation < world.options.seaLevel + 0.9) return NaN
  if (!Number.isNaN(s.waterLevel) && s.elevation <= s.waterLevel + 0.55) return NaN
  if (s.river > 0.012) return NaN
  if (s.temperature < world.options.ground.snowTemperature) return NaN
  return world.height(x, z)
}
const floraGrass = await Grass.create({
  camera,
  renderer,
  frame,
  origin: frame.origin,
  terrain: grassTerrain,
  sun: sky.sun,
  preset: 'utahSteppe',
  type: 'blades',
  detail: 'ambient',
  tileSize: 25,
  maxDistance: 95,
  bladeWidth: 0.045,
  lods: [
    { distance: 14, density: 1, segments: 2 },
    { distance: 36, density: 0.38, segments: 1 },
    { distance: 68, density: 0.14, segments: 1 },
    { distance: 95, density: 0.04, segments: 1 }
  ],
  maxBladeHeight: 0.34,
  cameraClearance: 2.6,
  maxSlope: 0.82,
  buildBudget: 2,
  onProgress: (f, d) => floraTask.update(0.8 + f * 0.2, d),
  density: (x, z) => {
    if (isNearPlacedAsset(x, z, 2.0)) return 0
    const s = sampleFloraCached(x, z)
    const aboveSea = s.elevation - world.options.seaLevel
    const aboveWater = Number.isNaN(s.waterLevel) ? Infinity : s.elevation - s.waterLevel
    if (aboveSea < 0.9 || aboveWater < 0.55 || s.river > 0.012) return 0
    const seaFade = THREE.MathUtils.smoothstep(aboveSea, 0.9, 2.2)
    const waterFade = Number.isNaN(s.waterLevel) ? 1 : THREE.MathUtils.smoothstep(aboveWater, 0.55, 1.4)
    let minPad = 1
    for (const e of entries) {
      if (e.asset.placement.surface === 'air') continue
      const d = Math.hypot(x - e.plan.x, z - e.plan.z) - (e.radius + 2.0)
      if (d < 2.5) minPad = Math.min(minPad, THREE.MathUtils.smoothstep(d, 0, 2.5))
    }
    return Math.min(1, 0.8 * seaFade * waterFade * minPad)
  },
  sampleColor: (x, z) => {
    const s = sampleFloraCached(x, z)
    let r = 0,
      g = 0,
      b = 0,
      wSum = 0
    for (let k = 0; k < s.count; k++) {
      const idx = s.biomes[k]
      const w = s.weights[k]
      r += biomeTintTable[idx * 3] * w
      g += biomeTintTable[idx * 3 + 1] * w
      b += biomeTintTable[idx * 3 + 2] * w
      wSum += w
    }
    if (wSum > 1e-4) {
      grassColorOut[0] = r / wSum
      grassColorOut[1] = g / wSum
      grassColorOut[2] = b / wSum
    } else {
      grassColorOut[0] = grassColorOut[1] = grassColorOut[2] = 1
    }
    return grassColorOut
  }
})
scene.add(floraGrass.object)
floraScatter.update(14)
await yieldToMain()
await warmTerrainAsync(terrain, 400)
await warmRiversAsync(rivers, 300)
await warmGrassAsync(floraGrass, 250, (f, d) => floraTask.update(0.9 + f * 0.1, d))
floraTask.done('Gallery ready')
refreshFloraMask = () => {
  floraScatter.regenerate()
  floraScatter.update(24)
  floraGrass.setTerrain(grassTerrain)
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
  registry,
  placed,
  entries,
  focusAsset,
  frameOverview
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
  syncShadowRange(camera.position.distanceTo(controls.target))
  env.follow(controls.target, 0)

  const alt = Math.max(0, sky.state.altitude)
  ocean.object.visible = alt < 20_000
  rivers.object.visible = alt < 8_000

  ocean.update(dt)
  rivers.update(dt)
  setTreeEnvironment({ sun: sky.sun })
  floraScatter.update()
  if (sky.sun !== lastGalleryGrassSun) {
    lastGalleryGrassSun = sky.sun
    floraGrass.set({ sun: sky.sun })
  }
  floraGrass.update()
  env.render()
})
