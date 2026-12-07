import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import {
  createGdAssetCache,
  GD_FOOTPRINTS,
  GD_ROOF_STYLES,
  GdBuilding,
  listGdBuildingTypes,
  loadGdAssetManifest,
  loadGdBuildingAssets,
  resolveGdBuildingTypeOptions,
  type GdBuildingAssets,
  type GdBuildingInput,
  type GdFootprint,
  type GdRoofStyle
} from 'threejs-city'

const params = new URLSearchParams(location.search)
if (params.get('hideui') === '1') {
  document.body.classList.add('hide-ui')
}

const hud = document.getElementById('hud')!
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  forceWebGL: params.has('webgl')
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.0
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()
scene.background = new THREE.Color('#c3d6e8')
scene.fog = new THREE.Fog('#c3d6e8', 110, 320)

const pmrem = new THREE.PMREMGenerator(renderer)
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
scene.environmentIntensity = 0.5

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.15, 600)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.maxPolarAngle = Math.PI * 0.495

const sun = new THREE.DirectionalLight('#fff2dd', 3.1)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.bias = -0.0004
sun.shadow.normalBias = 0.03
scene.add(sun, sun.target)

const hemi = new THREE.HemisphereLight('#d7e6f7', '#6c685f', 0.85)
scene.add(hemi)

// Ground plaza seated slightly below y = 0 so flush ground-floor bases and driveways never z-fight.
const groundGeo = new THREE.PlaneGeometry(320, 320)
const groundMat = new THREE.MeshStandardMaterial({ color: '#9ea19c', roughness: 0.94, metalness: 0.0 })
const ground = new THREE.Mesh(groundGeo, groundMat)
ground.rotation.x = -Math.PI / 2
ground.position.y = -0.003
ground.receiveShadow = true
scene.add(ground)

// UI elements
const elType = document.getElementById('typeSelect') as HTMLSelectElement
const elSeed = document.getElementById('seedSlider') as HTMLInputElement
const elSeedVal = document.getElementById('seedVal')!
const elFootprint = document.getElementById('footprintSelect') as HTMLSelectElement
const elRoof = document.getElementById('roofSelect') as HTMLSelectElement
const elSizeX = document.getElementById('sizeXSlider') as HTMLInputElement
const elSizeXVal = document.getElementById('sizeXVal')!
const elSizeY = document.getElementById('sizeYSlider') as HTMLInputElement
const elSizeYVal = document.getElementById('sizeYVal')!
const elSizeZ = document.getElementById('sizeZSlider') as HTMLInputElement
const elSizeZVal = document.getElementById('sizeZVal')!
const elWingDrop = document.getElementById('wingDropSlider') as HTMLInputElement
const elWingDropVal = document.getElementById('wingDropVal')!
const elSetback = document.getElementById('setbackSlider') as HTMLInputElement
const elSetbackVal = document.getElementById('setbackVal')!
const elNoise = document.getElementById('noiseSlider') as HTMLInputElement
const elNoiseVal = document.getElementById('noiseVal')!
const elPitch = document.getElementById('pitchSlider') as HTMLInputElement
const elPitchVal = document.getElementById('pitchVal')!
const elRise = document.getElementById('riseSlider') as HTMLInputElement
const elRiseVal = document.getElementById('riseVal')!
const elClutter = document.getElementById('clutterSlider') as HTMLInputElement
const elClutterVal = document.getElementById('clutterVal')!
const elReset = document.getElementById('resetBtn') as HTMLButtonElement

for (const fp of GD_FOOTPRINTS) {
  const opt = document.createElement('option')
  opt.value = fp
  opt.textContent = fp
  elFootprint.appendChild(opt)
}
for (const rf of GD_ROOF_STYLES) {
  const opt = document.createElement('option')
  opt.value = rf
  opt.textContent = rf
  elRoof.appendChild(opt)
}

const manifestUrl = '/assets/glb/manifest.json'
const manifest = await loadGdAssetManifest(manifestUrl)
const typeSlugs = listGdBuildingTypes(manifest)
const assetCache = createGdAssetCache()

// Populate grouped building-type selector
const groups = ['city', 'suburban', 'rural']
for (const grp of groups) {
  const og = document.createElement('optgroup')
  og.label = grp.charAt(0).toUpperCase() + grp.slice(1)
  for (const slug of typeSlugs) {
    const spec = manifest.buildingTypes[slug]
    if (spec.group !== grp) continue
    const opt = document.createElement('option')
    opt.value = slug
    opt.textContent = spec.name
    og.appendChild(opt)
  }
  elType.appendChild(og)
}

const requestedType = params.get('type')
let activeType = requestedType && manifest.buildingTypes[requestedType] ? requestedType : 'brownstone'
elType.value = activeType

const azDeg = Number.isFinite(Number(params.get('az'))) && params.has('az') ? Number(params.get('az')) : -36
const elDeg = Number.isFinite(Number(params.get('el'))) && params.has('el') ? Number(params.get('el')) : 21

let building: GdBuilding | null = null
let activeAssets: GdBuildingAssets | null = null
let loadToken = 0

function syncControlsFromBuilding(b: GdBuilding): void {
  const o = b.options
  elSeed.value = String(o.seed)
  elSeedVal.textContent = String(o.seed)
  elFootprint.value = o.footprint
  elRoof.value = o.roofStyle
  elSizeX.value = String(o.sizeX)
  elSizeXVal.textContent = String(o.sizeX)
  elSizeY.value = String(o.sizeY)
  elSizeYVal.textContent = String(o.sizeY)
  elSizeZ.value = String(o.sizeZ)
  elSizeZVal.textContent = String(o.sizeZ)
  elWingDrop.value = String(o.wingDrop)
  elWingDropVal.textContent = String(o.wingDrop)
  elSetback.value = o.setback.toFixed(2)
  elSetbackVal.textContent = o.setback.toFixed(2)
  elNoise.value = o.heightNoise.toFixed(2)
  elNoiseVal.textContent = o.heightNoise.toFixed(2)
  elPitch.value = o.roofPitch.toFixed(2)
  elPitchVal.textContent = o.roofPitch.toFixed(2)
  elRise.value = o.roofMaxRise.toFixed(2)
  elRiseVal.textContent = o.roofMaxRise.toFixed(2)
  elClutter.value = o.clutterDensity.toFixed(2)
  elClutterVal.textContent = o.clutterDensity.toFixed(2)
}

function frameBuilding(b: GdBuilding): void {
  const box = b.stats.bounds
  if (box.isEmpty()) return
  const center = new THREE.Vector3()
  const size = new THREE.Vector3()
  box.getCenter(center)
  box.getSize(size)

  const radius = Math.max(size.length() * 0.5, 4)
  const fovRad = THREE.MathUtils.degToRad(camera.fov)
  const dist = (radius / Math.sin(fovRad * 0.5)) * 0.88
  const az = THREE.MathUtils.degToRad(azDeg)
  const el = THREE.MathUtils.degToRad(elDeg)

  controls.target.set(center.x, center.y * 0.92, center.z)
  camera.position.set(
    center.x + Math.sin(az) * Math.cos(el) * dist,
    center.y * 0.92 + Math.sin(el) * dist,
    center.z + Math.cos(az) * Math.cos(el) * dist
  )
  controls.update()

  // Tightly fit directional shadow camera to the building bounds for crisp, acne-free shadows
  const extent = Math.max(radius * 1.45, 12)
  sun.target.position.copy(center)
  sun.position.set(center.x + extent * 1.1, center.y + extent * 1.6, center.z + extent * 0.95)
  Object.assign(sun.shadow.camera, {
    left: -extent,
    right: extent,
    top: extent,
    bottom: -extent,
    near: 1,
    far: extent * 5
  })
  sun.shadow.camera.updateProjectionMatrix()
}

function updateHud(b: GdBuilding, loadMs?: number): void {
  const s = b.stats
  const o = b.options
  const spec = b.assets.typeSpec
  const loadStr = loadMs !== undefined ? ` · loaded in ${loadMs.toFixed(0)} ms` : ''
  hud.textContent =
    `threejs-city · GD Building · ${spec.name} (${spec.group})\n` +
    `seed ${o.seed} · ${o.sizeX}x${o.sizeY}x${o.sizeZ} · ${o.footprint} · ${o.roofStyle} roof\n` +
    `${s.solidCells} solid cells · ${s.moduleInstances} modules + ${s.clutterInstances} clutter (${s.instancedMeshCount} InstancedMeshes)\n` +
    `${s.roofTriangles.toLocaleString()} roof tris · ${s.totalTriangles.toLocaleString()} total tris${loadStr}`
}

async function selectType(slug: string, initialOverrides: GdBuildingInput = {}, reframe = true): Promise<void> {
  const token = ++loadToken
  activeType = slug
  hud.textContent = `loading ${manifest.buildingTypes[slug]?.name ?? slug}…`
  const t0 = performance.now()
  const loaded = await loadGdBuildingAssets(manifest, slug, {
    baseUrl: '/assets/glb/',
    cache: assetCache,
    anisotropy: 16
  })
  if (token !== loadToken) return

  activeAssets = loaded
  if (!building) {
    building = new GdBuilding(loaded, initialOverrides)
    scene.add(building.object)
  } else {
    building.setAssets(loaded, initialOverrides)
  }

  syncControlsFromBuilding(building)
  if (reframe) frameBuilding(building)
  updateHud(building, performance.now() - t0)
  Object.assign(globalThis, { building, scene, camera, controls, manifest, selectType })
}

// Parse optional URL overrides for first load
const initialOverrides: GdBuildingInput = {}
if (params.has('seed')) initialOverrides.seed = Number(params.get('seed'))
if (params.has('footprint')) initialOverrides.footprint = params.get('footprint') as GdFootprint
if (params.has('roof')) initialOverrides.roofStyle = params.get('roof') as GdRoofStyle
if (params.has('sizeX')) initialOverrides.sizeX = Number(params.get('sizeX'))
if (params.has('sizeY')) initialOverrides.sizeY = Number(params.get('sizeY'))
if (params.has('sizeZ')) initialOverrides.sizeZ = Number(params.get('sizeZ'))

await selectType(activeType, initialOverrides, true)

// Wire UI controls
elType.addEventListener('change', () => {
  void selectType(elType.value, {}, true)
})

elSeed.addEventListener('input', () => {
  if (!building || !activeAssets) return
  const seed = Number(elSeed.value)
  // Re-derive seeded footprint, roof style, and wing drop when seed changes (matching Blender make_building)
  const derived = resolveGdBuildingTypeOptions(activeAssets.typeSpec, { seed }, activeAssets)
  building.reset(derived)
  syncControlsFromBuilding(building)
  updateHud(building)
})

const bindChange = (el: HTMLInputElement | HTMLSelectElement, apply: () => GdBuildingInput): void => {
  el.addEventListener('input', () => {
    if (!building) return
    building.set(apply())
    syncControlsFromBuilding(building)
    updateHud(building)
  })
}

bindChange(elFootprint, () => ({ footprint: elFootprint.value as GdFootprint }))
bindChange(elRoof, () => ({ roofStyle: elRoof.value as GdRoofStyle }))
bindChange(elSizeX, () => ({ sizeX: Number(elSizeX.value) }))
bindChange(elSizeY, () => ({ sizeY: Number(elSizeY.value) }))
bindChange(elSizeZ, () => ({ sizeZ: Number(elSizeZ.value) }))
bindChange(elWingDrop, () => ({ wingDrop: Number(elWingDrop.value) }))
bindChange(elSetback, () => ({ setback: Number(elSetback.value) }))
bindChange(elNoise, () => ({ heightNoise: Number(elNoise.value) }))
bindChange(elPitch, () => ({ roofPitch: Number(elPitch.value) }))
bindChange(elRise, () => ({ roofMaxRise: Number(elRise.value) }))
bindChange(elClutter, () => ({ clutterDensity: Number(elClutter.value) }))

elReset.addEventListener('click', () => {
  if (!building) return
  building.reset({})
  syncControlsFromBuilding(building)
  frameBuilding(building)
  updateHud(building)
})

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

renderer.setAnimationLoop(() => {
  controls.update()
  renderer.render(scene, camera)
})
