import * as THREE from 'three/webgpu'
import { cameraPosition, distance, float, mx_noise_float, positionWorld, smoothstep } from 'three/tsl'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { hash01, mulberry32, seedOf, World, WorldTerrain } from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
import { City, mergeOptions, pointInPolygon, SETTLEMENT_SIZES, type CityInput, type CityPlan } from 'threejs-city'
import { Props } from 'threejs-props'
import { Sky } from 'threejs-sky'
import {
  createBarkMaterial,
  createLeafMaterial,
  generateTree,
  setTreeEnvironment,
  species,
  type SpeciesName
} from 'threejs-trees'
import { Traffic } from 'threejs-vehicles'
import { Ocean, Rivers, WaterPrepass } from 'threejs-water'
import { applyMaterialStatesTo, createMaterialStateUniforms, setMaterialStateUniforms } from 'threejs-weathering'
import { classOf, createPanel, specOptions, type PanelClass } from '../../shared/panel'
import {
  createGlobeWorld,
  DEMO_GLOBE_ATMOSPHERE,
  DEMO_GLOBE_CLOUDS,
  DEMO_GLOBE_PLANET_CENTER,
  setGlobeSkySun,
  syncGlobeTerrain,
  updateGlobeClipPlanes
} from '../../shared/globe'
import {
  DEFAULT_PLANNER_MAP,
  drawPlannerMap,
  demoSites,
  panels,
  PLANNER_MODES,
  plannerPopulation,
  siteInput,
  type PlannerMapOptions
} from '../shared/city.panel'

// threejs-city demo: a settlement placed by the settlement planner (generatePopulation, then planCities) on a
// threejs-biomes world with streaming WorldTerrain (weather-synced via applyMaterialStatesTo), physically based
// threejs-sky atmosphere + IBL + aerial haze, camera-following adaptive shadows, threejs-water Ocean & Rivers,
// street/park threejs-trees, and ambient Traffic.
// Keys (they drive the panel): 1–6 class · R new seed · N night · W wet · S snow · B burn · D damage · G layout

const params = new URLSearchParams(location.search)
const hud = document.getElementById('hud')
const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
const webgpu = !params.has('webgl') && gpu !== undefined && (await gpu.requestAdapter()) !== null
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false,
  reversedDepthBuffer: webgpu,
  forceWebGL: !webgpu
})
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 0.85
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init()
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.5, 350_000)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.maxPolarAngle = Math.PI * 0.495
controls.minDistance = 4
controls.maxDistance = 350_000

const world = createGlobeWorld({ seed: 11 })
const origin = world.frame.origin
const best = demoSites(world)
const planner = plannerPopulation(world)
let site = best('town')

// The settlement planner's hex map, in the page: same world, same population that picked `site` (marked on it).
const mapCanvas = document.getElementById('map') as HTMLCanvasElement
const mapOptions: PlannerMapOptions = { ...DEFAULT_PLANNER_MAP }
const mapPanel: PanelClass = {
  name: 'Map',
  target: mapOptions,
  ranges: { hexResolution: [-1, 10, 1] },
  choices: { mode: PLANNER_MODES },
  onChange: () => drawMap()
}
function drawMap() {
  drawPlannerMap(mapCanvas, world, planner, mapOptions, [site.x, site.z])
}

// Physically based sky, outdoor PMREM IBL, clouds, aerial haze, and camera-following sun shadows.
const sky = await Sky.create({
  renderer,
  scene,
  camera,
  world,
  clock: { date: '2026-06-21T15:30:00Z', paused: true },
  observer: { frame: 'planet', planetCenter: DEMO_GLOBE_PLANET_CENTER },
  atmosphere: DEMO_GLOBE_ATMOSPHERE,
  lighting: {
    fog: true,
    fogDensity: 0.00028,
    environment: true,
    environmentIntensity: 0.55,
    environmentThreshold: 2,
    lightDistance: 1200,
    autoExposure: false,
    nightAmbient: 0.18
  },
  clouds: DEMO_GLOBE_CLOUDS
})
function syncGlobeSun(hour: number, nightBlend = 0) {
  const dayPhase = Math.sin(((hour - 6) / 12) * Math.PI)
  const dayElev = hour >= 6 && hour <= 18 ? 4 + 44 * Math.max(0, dayPhase) : -14
  const elev = THREE.MathUtils.lerp(dayElev, -14, nightBlend)
  const az = ((hour - 6) * 15 + 90) % 360
  setGlobeSkySun(sky, elev, az)
}
syncGlobeSun(15.5, 0)
sky.follow(controls.target)
sky.sun.shadow.mapSize.set(webgpu ? 4096 : 2048, webgpu ? 4096 : 2048)
sky.sun.shadow.bias = -0.0004
sky.sun.shadow.normalBias = 0.04
Object.assign(sky.sun.shadow.camera, { left: -180, right: 180, top: 180, bottom: -180, near: 10, far: 3200 })
let lastShadowHalf = 180

// Gentle sky/ground ambient fill during day so shadow sides stay readable on WebGL2 and WebGPU alike.
const dayFill = new THREE.HemisphereLight('#c4dcff', '#5e5545', 0.25)
scene.add(dayFill)

// Streaming LOD terrain with street-scale micro-texture and weather states synced to the city.
const terrainWeather = createMaterialStateUniforms()
const terrain = await WorldTerrain.create({
  world,
  camera,
  scene,
  origin,
  createWorker: () => new TerrainWorker(),
  minChunkSize: 4,
  lodFactor: 1.8,
  viewDistance: 240_000,
  receiveShadow: true,
  castShadow: false,
  material: { detail: 1, detailScale: 1.2, detailDistance: 240, bump: 1.1 }
})
const microGrain = mx_noise_float(positionWorld.mul(3.8))
  .mul(0.08)
  .add(mx_noise_float(positionWorld.mul(14)).mul(0.04))
const microFade = float(1).sub(smoothstep(12, 75, distance(positionWorld, cameraPosition)))
const baseTerrainColor = terrain.material.colorNode
if (baseTerrainColor) {
  terrain.material.colorNode = baseTerrainColor.mul(float(1).add(microGrain.mul(microFade)))
}
applyMaterialStatesTo(terrain.material, terrainWeather, { cutout: false })

// Ocean and flowing rivers from threejs-water.
const prepass = webgpu ? new WaterPrepass({ camera, resolutionScale: 0.5 }) : null
const ocean = await Ocean.create({ camera, scene, renderer, world, origin, sun: sky.sun, prepass })
const rivers = await Rivers.create({
  camera,
  scene,
  renderer,
  world,
  origin,
  sun: sky.sun,
  maxDistance: 2500,
  buildBudget: 4,
  prepass
})

// Pre-generated tree prototypes (street, park, and countryside species), instanced per city plan.
const TREE_SPECIES: readonly SpeciesName[] = ['maple', 'oak', 'birch', 'spruce', 'olive', 'palm']
interface TreeProto {
  trunkGeo: THREE.BufferGeometry
  leavesGeo: THREE.BufferGeometry | null
  barkMat: THREE.MeshStandardNodeMaterial
  leafMat: THREE.MeshStandardNodeMaterial
}
const treeProtos = new Map<SpeciesName, TreeProto>()
for (const name of TREE_SPECIES) {
  const p = species[name]
  const geo = generateTree(p, 11 + name.length * 17, { detail: 0.72 })
  treeProtos.set(name, {
    trunkGeo: geo.trunk,
    leavesGeo: geo.leaves,
    barkMat: createBarkMaterial(p),
    leafMat: createLeafMaterial(p)
  })
}
const treesGroup = new THREE.Group()
treesGroup.name = 'CityTrees'
scene.add(treesGroup)

function clearTrees() {
  for (const child of treesGroup.children) {
    if (child instanceof THREE.InstancedMesh) child.dispose()
  }
  treesGroup.clear()
}

// Ambient traffic on the city's road network.
const traffic = new Traffic({ max: 140, spawnRate: 45, population: 0.6, parked: 0.25 })
scene.add(traffic.object)

function applyTrafficShadows() {
  traffic.object.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = true
      obj.receiveShadow = true
    }
  })
}

let input: CityInput = {} // everything changed in the panel, kept when a new size moves the city to another site
let city!: City
const warmCam = new THREE.PerspectiveCamera(50, 1, 1, 100)

// Only ever called from `queue` (or before it exists), so regenerations never overlap.
async function place() {
  city?.dispose()
  city = await City.create({ world, origin, camera, scene, size: 'town', ...mergeOptions(siteInput(site), input) })
  const r = city.plan?.radius ?? 500
  const y = world.height(site.x, site.z)
  controls.target.set(site.x, y, site.z)
  camera.position.set(site.x + r * 0.9, y + r * 0.7, site.z + r * 1.1)
  camera.updateMatrixWorld()
  rivers.set({ maxDistance: Math.min(4500, Math.max(2000, r * 2.4)) })
  terrain.update(120)
  drawMap()
  Object.assign(globalThis, { city, camera, controls, world, sky, terrain, ocean, rivers, traffic, disposeScene })
}
await place()

// A farm's hay bales and pasture fences, through threejs-props (rebuilt whenever the plan changes).
let props: Props | null = null
let propsPlan: unknown = null
function syncFarmProps() {
  if (city.plan === propsPlan) return
  propsPlan = city.plan
  props?.dispose()
  props = null
  const farm = city.plan?.farm
  if (!farm?.props.length) return
  props = new Props({ placements: farm.props, states: city.options.weather.roads })
  city.local.add(props.object)
}

// Street, park, and countryside trees rebuilt whenever the city plan changes.
let treesPlan: unknown = null
function syncTrees() {
  const plan = city.plan
  if (!plan || plan === treesPlan) return
  treesPlan = plan
  clearTrees()

  const palette: SpeciesName[] =
    plan.architecture === 'cold'
      ? ['spruce', 'birch']
      : plan.architecture === 'arid'
        ? ['olive', 'palm']
        : ['maple', 'oak', 'birch']
  const streetSpecies: SpeciesName =
    plan.architecture === 'cold' ? 'birch' : plan.architecture === 'arid' ? 'olive' : 'birch'

  const buckets = new Map<SpeciesName, THREE.Matrix4[]>()
  for (const s of palette) buckets.set(s, [])
  const maxTrees = 1100
  let total = 0

  const roadClear = (x: number, z: number, minPad = 2.0): boolean => {
    for (const e of plan.graph.edges) {
      const a = plan.graph.nodes[e.a],
        b = plan.graph.nodes[e.b]
      const abx = b.x - a.x,
        abz = b.z - a.z
      const l2 = abx * abx + abz * abz || 1
      const t = Math.min(1, Math.max(0, ((x - a.x) * abx + (z - a.z) * abz) / l2))
      const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t))
      if (d < e.width / 2 + e.sidewalk + minPad) return false
    }
    return true
  }

  const pushTree = (name: SpeciesName, x: number, y: number, z: number, scale: number, yaw: number) => {
    if (total >= maxTrees) return
    const list = buckets.get(name)
    if (!list) return
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(scale, scale, scale)
    )
    list.push(m)
    total++
  }

  const rand = mulberry32(seedOf(city.options.seed) ^ 0x74ee)
  const treeOffset = city.options.terrain.roadOffset + city.options.roadLook.kerbHeight - 0.04

  // 1. Park trees inside park lots.
  for (const lot of plan.lots) {
    if (lot.district !== 'park' || total >= maxTrees) continue
    let minX = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxZ = -Infinity
    for (const [x, z] of lot.polygon) {
      minX = Math.min(minX, x)
      minZ = Math.min(minZ, z)
      maxX = Math.max(maxX, x)
      maxZ = Math.max(maxZ, z)
    }
    const step = 14
    for (let x = minX + step * 0.5; x < maxX && total < maxTrees; x += step) {
      for (let z = minZ + step * 0.5; z < maxZ && total < maxTrees; z += step) {
        const px = x + (rand() - 0.5) * step * 0.7
        const pz = z + (rand() - 0.5) * step * 0.7
        if (!pointInPolygon(px, pz, lot.polygon)) continue
        if (plan.site.wet(px, pz) || !roadClear(px, pz, 2.5)) continue
        const sp = palette[Math.floor(rand() * palette.length)]
        pushTree(sp, px, world.height(px, pz) - 0.08, pz, 0.65 + rand() * 0.4, rand() * Math.PI * 2)
      }
    }
  }

  // 2. Street trees along urban paved sidewalks (offset between street lights and clear of junctions).
  for (const e of plan.graph.edges) {
    if (total >= maxTrees) break
    if (e.bridge || e.surface !== 'asphalt' || e.sidewalk < 1.8) continue
    const len = plan.graph.length(e.id)
    const usable = len - 24
    if (usable <= 0) continue
    const n = Math.max(1, Math.floor(usable / 28))
    const a = plan.graph.nodes[e.a],
      b = plan.graph.nodes[e.b]
    const ux = (b.x - a.x) / len,
      uz = (b.z - a.z) / len
    const lx = -uz,
      lz = ux
    const pts = plan.profiles[e.id].points
    const yAt = (t: number) => {
      const f = t * (pts.length - 1)
      const i = Math.min(pts.length - 2, Math.floor(f))
      return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * (f - i)
    }
    const lat = e.width / 2 + Math.min(e.sidewalk - 0.5, 0.85)
    for (let i = 0; i < n && total < maxTrees; i++) {
      const t = (12 + ((i + 0.5) / n) * usable) / len
      const side = (i + e.id) % 2 === 0 ? 1 : -1
      const px = a.x + ux * (t * len) + lx * side * lat
      const pz = a.z + uz * (t * len) + lz * side * lat
      if (plan.site.wet(px, pz) || city.buildingAt(px, pz)) continue
      const sp = e.type === 'primary' && palette.length > 0 ? palette[i % palette.length] : streetSpecies
      const scale = sp === 'birch' ? 0.42 + rand() * 0.14 : 0.46 + rand() * 0.14
      pushTree(sp, px, yAt(t) + treeOffset, pz, scale, rand() * Math.PI * 2)
    }
  }

  // 3. Light countryside / outskirts trees around the settlement (skipping roads, buildings, and farm fields).
  const farm = plan.farm
  const ruralQuota = Math.min(220, Math.max(30, maxTrees - total))
  const rOut = plan.radius
  for (let i = 0; i < ruralQuota * 3 && total < maxTrees; i++) {
    const ang = hash01(i, 19, 3, seedOf(city.options.seed)) * Math.PI * 2
    const dist = rOut * (0.65 + hash01(i, 31, 7, seedOf(city.options.seed)) * 0.9)
    const px = plan.center[0] + Math.cos(ang) * dist
    const pz = plan.center[1] + Math.sin(ang) * dist
    if (city.buildingAt(px, pz) || !roadClear(px, pz, 4.5)) continue
    if (farm) {
      if (pointInPolygon(px, pz, farm.yard)) continue
      if (farm.fields.some((f) => pointInPolygon(px, pz, f.polygon))) continue
    }
    const smp = world.sample(px, pz)
    if (smp.waterLevel > smp.elevation) continue
    if (plan.site.contains(px, pz) && plan.site.slope(px, pz) > 0.55) continue
    const sp = palette[i % palette.length]
    pushTree(sp, px, smp.elevation - 0.1, pz, 0.7 + (i % 5) * 0.08, ang)
  }

  for (const [sp, matrices] of buckets) {
    if (!matrices.length) continue
    const proto = treeProtos.get(sp)
    if (!proto) continue
    const trunk = new THREE.InstancedMesh(proto.trunkGeo, proto.barkMat, matrices.length)
    trunk.castShadow = trunk.receiveShadow = true
    for (let i = 0; i < matrices.length; i++) trunk.setMatrixAt(i, matrices[i])
    trunk.instanceMatrix.needsUpdate = true
    trunk.computeBoundingSphere()
    treesGroup.add(trunk)
    if (proto.leavesGeo) {
      const leaves = new THREE.InstancedMesh(proto.leavesGeo, proto.leafMat, matrices.length)
      leaves.castShadow = leaves.receiveShadow = true
      for (let i = 0; i < matrices.length; i++) leaves.setMatrixAt(i, matrices[i])
      leaves.instanceMatrix.needsUpdate = true
      leaves.computeBoundingSphere()
      treesGroup.add(leaves)
    }
  }
}

// Traffic synced to city plan: warm-started with an off-scene dummy camera so vehicles are on the streets immediately.
let trafficPlan: CityPlan | null = null
function syncTraffic() {
  const plan = city.plan
  if (!plan || plan === trafficPlan) return
  trafficPlan = plan
  const sizePop: Record<string, number> = {
    farmstead: 0.12,
    hamlet: 0.2,
    village: 0.35,
    town: 0.6,
    city: 0.85,
    metropolis: 0.9
  }
  const sizeParked: Record<string, number> = {
    farmstead: 0.05,
    hamlet: 0.08,
    village: 0.15,
    town: 0.25,
    city: 0.3,
    metropolis: 0.3
  }
  const sz = city.options.size
  traffic.object.position.y = city.options.terrain.roadOffset
  traffic.set({
    seed: city.options.seed,
    population: sizePop[sz] ?? 0.5,
    parked: sizeParked[sz] ?? 0.2,
    innerRadius: 12,
    outerRadius: Math.max(420, plan.radius * 1.15),
    spawnRate: 120
  })
  traffic.setRoads(city.graph)
  applyTrafficShadows()

  // Warm-start with an upward-looking off-screen dummy camera at the settlement centre so vehicles populate roads on Frame 1.
  const y = world.height(site.x, site.z)
  warmCam.position.set(site.x, y + 60, site.z)
  warmCam.lookAt(site.x, y + 500, site.z)
  warmCam.updateMatrixWorld()
  for (let i = 0; i < 35; i++) traffic.update(0.1, warmCam)

  traffic.set({
    innerRadius: Math.min(70, Math.max(24, plan.radius * 0.2)),
    outerRadius: Math.max(1100, plan.radius * 2.5),
    spawnRate: 45
  })
  lastOuterRadius = -1
  lastWeatherKey = ''
}

// Panel changes are batched (a layout change regenerates the city); a new size picks that size's best site.
let pending: CityInput = {}
let timer: ReturnType<typeof setTimeout> | undefined
let queue = Promise.resolve()
function flush() {
  queue = queue
    .then(async () => {
      const p = pending
      pending = {}
      if (!Object.keys(p).length) return
      if (p.size) {
        site = best(p.size)
        await place()
      } else city.set(p)
    })
    .catch((e) => console.error(e))
}
const cityInput = {
  set(change: CityInput) {
    input = mergeOptions(input, change)
    pending = mergeOptions(pending, change)
    clearTimeout(timer)
    timer = setTimeout(flush, 100)
  }
}
const cityClass = classOf('City', cityInput, city.options, specOptions(panels['threejs-city'].City))
const gui = createPanel([{ name: 'threejs-city', classes: [cityClass, mapPanel] }], { title: 'threejs-city' })
const ui = {
  timeOfDay: 15.5,
  trees: true,
  traffic: true,
  water: true,
  streetView: () => {
    const y = world.height(site.x, site.z)
    controls.target.set(site.x, y + 2, site.z)
    camera.position.set(site.x + 28, y + 12, site.z + 36)
  }
}
const sandbox = gui.addFolder('sandbox')
sandbox
  .add(ui, 'timeOfDay', 0, 24, 0.1)
  .name('time of day')
  .onChange((h: number) => syncGlobeSun(h, city.options.facade.night))
sandbox.add(ui, 'trees').onChange((v: boolean) => (treesGroup.visible = v))
sandbox.add(ui, 'traffic').onChange((v: boolean) => (traffic.object.visible = v))
sandbox.add(ui, 'water').onChange((v: boolean) => {
  ocean.object.visible = v
  rivers.object.visible = v
})
sandbox.add(ui, 'streetView').name('street-level view')

// Sets an option through its panel control, so keys update the panel and the shared URL too.
function setOption(path: string[], value: unknown) {
  const parent = path.slice(0, -1).reduce((o, k) => o[k], cityClass.target)
  gui
    .controllersRecursive()
    .find((c) => c.object === parent && c.property === path.at(-1))
    ?.setValue(value)
}

const styles = ['auto', 'grid', 'radial', 'organic']
let fade: number | null = null // N: night fades towards this, then lands in the panel
const onKeyDown = (e: KeyboardEvent) => {
  if (e.target instanceof Element && e.target.closest('input, textarea, select')) return
  const k = e.key.toLowerCase()
  const t = cityClass.target
  const size = SETTLEMENT_SIZES[Number(k) - 1]
  if (size) setOption(['size'], size)
  if (k === 'r') setOption(['seed'], (Number(t.seed) || 0) + 1)
  if (k === 'g') setOption(['style'], styles[(styles.indexOf(t.style) + 1) % styles.length])
  if (k === 'n') fade = (fade ?? city.options.facade.night) > 0.5 ? 0 : 1
  const toggle = { w: 'wetness', s: 'snow', b: 'burn', d: 'damage' } as const
  if (k in toggle) {
    const key = toggle[k as keyof typeof toggle]
    const v = t.weather.walls[key] ? 0 : key === 'burn' || key === 'damage' ? 0.6 : 1
    for (const group of ['walls', 'roofs', 'roads']) setOption(['weather', group, key], v)
  }
}
const onResize = () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
}
addEventListener('keydown', onKeyDown)
addEventListener('resize', onResize)

function disposeScene() {
  renderer.setAnimationLoop(null)
  removeEventListener('keydown', onKeyDown)
  removeEventListener('resize', onResize)
  clearTimeout(timer)
  city?.dispose()
  props?.dispose()
  traffic.dispose()
  clearTrees()
  for (const proto of treeProtos.values()) {
    proto.trunkGeo.dispose()
    proto.leavesGeo?.dispose()
    proto.barkMat.dispose()
    proto.leafMat.dispose()
  }
  rivers.dispose()
  ocean.dispose()
  prepass?.dispose()
  terrain.dispose()
  dayFill.dispose()
  sky.dispose()
  gui.destroy()
  renderer.dispose()
}
addEventListener('beforeunload', disposeScene)

let lastTick = performance.now()
let lastSkySync = -1
let lastOuterRadius = -1
let lastWeatherKey = ''

renderer.setAnimationLoop(() => {
  const now = performance.now()
  const dt = Math.min(0.05, Math.max(0, (now - lastTick) / 1000))
  lastTick = now

  controls.update()
  syncFarmProps()
  syncTrees()
  syncTraffic()

  if (fade !== null) {
    const n = city.options.facade.night,
      next = n + (fade - n) * 0.06
    if (Math.abs(fade - next) < 0.004) {
      setOption(['facade', 'night'], fade)
      fade = null
    } else city.set({ facade: { night: next } })
  }

  const panelNight = city.options.facade.night
  if (Math.abs(panelNight - lastSkySync) > 0.015) {
    lastSkySync = panelNight
    ui.timeOfDay = THREE.MathUtils.lerp(15.5, 22.0, panelNight)
    syncGlobeSun(ui.timeOfDay, panelNight)
  }

  // Adapt directional shadow frustum to camera distance so street level gets crisp shadows and overview covers the city.
  const camDist = camera.position.distanceTo(controls.target)
  const half = Math.round(THREE.MathUtils.clamp(camDist * 0.65, 90, 700) / 20) * 20
  if (half !== lastShadowHalf) {
    lastShadowHalf = half
    Object.assign(sky.sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half })
    sky.sun.shadow.camera.updateProjectionMatrix()
  }

  updateGlobeClipPlanes(camera, DEMO_GLOBE_PLANET_CENTER)
  sky.update(0)
  syncGlobeTerrain(terrain, world, sky.state.sunDirection, origin)

  const nightLevel = Math.max(panelNight, sky.night)
  city.uniforms.night.value = nightLevel
  dayFill.intensity = 0.25 * (1 - sky.night * 0.85)
  renderer.toneMappingExposure = THREE.MathUtils.lerp(0.85, 1.15, sky.night)

  // Sync water horizon/sky reflections with sky lighting.
  if (sky.lighting) {
    const fc = sky.lighting.fogColor
    for (const w of [ocean.uniforms, rivers.uniforms]) {
      w.horizonColor.value.setRGB(fc[0], fc[1], fc[2])
      w.skyColor.value.setRGB(fc[0] * 0.55, fc[1] * 0.72, Math.min(1, fc[2] * 1.15))
    }
  }

  // Sync weather states across terrain, farm props, trees, and traffic.
  const roadW = city.options.weather.roads
  const wKey = `${roadW.wetness}|${roadW.snow}|${roadW.burn}|${roadW.damage}|${nightLevel.toFixed(2)}`
  if (wKey !== lastWeatherKey) {
    lastWeatherKey = wKey
    setMaterialStateUniforms(terrainWeather, roadW)
    props?.set({ states: roadW })
    traffic.fleet.set({ lights: nightLevel, states: roadW })
  }
  setTreeEnvironment({
    sun: sky.sun,
    wetness: roadW.wetness,
    snow: roadW.snow,
    burn: roadW.burn,
    damage: roadW.damage
  })

  if (ui.traffic) {
    const r = city.plan?.radius ?? 500
    const nextOuter = Math.round(Math.max(1100, camDist * 1.8 + r))
    if (Math.abs(nextOuter - lastOuterRadius) > 25) {
      lastOuterRadius = nextOuter
      traffic.set({ outerRadius: nextOuter })
    }
    traffic.update(dt, camera)
  }

  const s = city.stats
  const farm = city.plan?.farm
  const crops = farm
    ? farm.fields.reduce<Record<string, number>>((m, f) => {
        m[f.crop] = (m[f.crop] ?? 0) + 1
        return m
      }, {})
    : null
  if (hud) {
    hud.textContent = `threejs-city — ${city.options.size} (${city.plan?.architecture ?? '…'}, ${city.plan?.style ?? '…'})
${s.buildings} buildings (${s.wfcBuildings} WFC) · ${s.roadKm.toFixed(1)} km roads · ${s.bridges} bridges · pop ≈ ${s.population.toLocaleString()}
${
  crops
    ? `${Object.entries(crops)
        .map(([k, n]) => `${n} ${k}`)
        .join(' · ')} · tractor ${farm?.vehicleSpots[0]?.working ? 'working' : 'parked'}\n`
    : ''
}${s.detailed} at full detail · ${traffic.count} vehicles · generated in ${s.generationMs.toFixed(0)} ms
1–6 class · R seed · G layout · N night · W wet · S snow · B burn · D damage`
  }

  if (prepass && ui.water) prepass.update(renderer, scene)
  renderer.render(scene, camera)
})
