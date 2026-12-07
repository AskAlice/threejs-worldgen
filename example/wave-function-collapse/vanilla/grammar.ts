import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import {
  ARCHITECTURAL_EXAMPLE_PRESETS,
  GraphGrammarModel,
  compileArchitecturalGrammar,
  type ArchitecturalExamplePreset,
  type CompiledGraphGrammar
} from 'threejs-wave-function-collapse'

/**
 * Grid-free procedural modeling with Paul Merrell's example-based graph grammars (ticket 44).
 *
 * Extracts half-edge primitives and cyclic boundary strings from planar architectural examples
 * (including 45° chamfered manors and 60°/120° hexagonal pavilions impossible on square WFC grids),
 * derives closed valid graphs, solves continuous vertex positions in the null space of the
 * edge-direction constraints with rejection sampling, supports live parallel morphs and curved
 * edges, extrudes watertight 3D buildings, and mounts real Blender WFC tileset decorations via
 * `InstancedSynthesisView` (with automatic synthetic fallback).
 */

const params = new URLSearchParams(location.search)
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  forceWebGL: params.has('webgl')
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.04
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()
scene.background = new THREE.Color('#bfd2e4')
scene.fog = new THREE.Fog('#bfd2e4', 95, 280)

const pmrem = new THREE.PMREMGenerator(renderer)
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
scene.environmentIntensity = 0.48

const camera = new THREE.PerspectiveCamera(44, innerWidth / innerHeight, 0.2, 500)
camera.position.set(34, 26, 36)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.target.set(0, 7, 0)
controls.update()

const sun = new THREE.DirectionalLight('#fff3df', 3.25)
sun.position.set(34, 44, 24)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.bias = -0.0005
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 2, far: 165 })
const hemi = new THREE.HemisphereLight('#d6e5f5', '#68635c', 0.85)
scene.add(sun, hemi)

// Architectural plaza ground plane (no strict grid lines—this generator is grid-free!).
const groundGeo = new THREE.PlaneGeometry(240, 240)
const groundMat = new THREE.MeshStandardNodeMaterial({ color: '#8f928f', roughness: 0.94, metalness: 0.02 })
const ground = new THREE.Mesh(groundGeo, groundMat)
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)

// Subtle radial compass ring on the plaza to highlight continuous non-orthogonal building angles.
const ringGeo = new THREE.RingGeometry(24.0, 24.18, 72)
ringGeo.rotateX(-Math.PI / 2)
const ringMat = new THREE.MeshStandardNodeMaterial({ color: '#71767a', roughness: 0.95 })
const ringMesh = new THREE.Mesh(ringGeo, ringMat)
ringMesh.position.y = 0.015
ringMesh.receiveShadow = true
scene.add(ringMesh)

// Parse initial URL query parameters.
const presetParam = params.get('preset') as ArchitecturalExamplePreset | null
let activePreset: ArchitecturalExamplePreset =
  presetParam && ARCHITECTURAL_EXAMPLE_PRESETS.includes(presetParam) ? presetParam : 'chamfered-manor'

const seedParam = Number(params.get('seed'))
let activeSeed = Number.isInteger(seedParam) && seedParam > 0 ? seedParam : 7

const stepsParam = Number(params.get('steps'))
let activeSteps = Number.isInteger(stepsParam) && stepsParam >= 1 && stepsParam <= 16 ? stepsParam : 6

const curvedParam = params.get('curved')
let activeCurvedMode: 'none' | 'exterior' | 'all' =
  curvedParam === 'exterior' || curvedParam === 'all' ? curvedParam : 'none'

const morphParam = Number(params.get('morph'))
let activeMorph = Number.isFinite(morphParam) ? Math.max(-1, Math.min(1, morphParam)) : 0

let showOverlay = params.get('overlay') === '1'
let showDecorations = params.get('decor') !== '0'
const activeVariant = params.get('variant') || 'auto'
const closeupParam = params.get('closeup')

const tilesetParam = params.get('tileset')
const forceSynthetic = params.has('synthetic') || tilesetParam === 'synthetic'
const tilesetUrls: readonly string[] | null = forceSynthetic
  ? null
  : tilesetParam
    ? [tilesetParam]
    : ['/assets/wfc/tileset.json']

// Cache compiled grammars per preset so switching presets is instant.
const grammarCache = new Map<ArchitecturalExamplePreset, CompiledGraphGrammar>()
const getGrammar = (preset: ArchitecturalExamplePreset): CompiledGraphGrammar => {
  let g = grammarCache.get(preset)
  if (!g) {
    g = compileArchitecturalGrammar(preset)
    grammarCache.set(preset, g)
  }
  return g
}

// Create initial model (loads real Blender WFC GLBs with retry, or falls back to synthetic assets).
const buildModelOptions = () => ({
  seed: activeSeed,
  targetSteps: activeSteps,
  parallelMorph: activeMorph,
  materialVariant: activeVariant,
  showGraphOverlay: showOverlay,
  showDecorations,
  curvedEdges: {
    mode: activeCurvedMode,
    curvature: 0.16,
    segments: 6,
    directionBias: 1
  }
})

let { model, usedFallback } = await GraphGrammarModel.createWithFallback(
  getGrammar(activePreset),
  tilesetUrls,
  buildModelOptions()
)
scene.add(model.object)

const frameCameraToModel = () => {
  const res = model.result
  if (!res) return
  if (closeupParam === 'mansard') {
    const vol = res.payload.building.volumes.find(
      (v) => !v.isOpen && v.floors > 0 && (v.roofStyle === 'mansard' || v.roofStyle === 'hip')
    )
    if (vol && vol.outerContour.length >= 3) {
      // Pick the front-most eave segment facing the camera (`+X, +Z` in 3D = `+x, -y` in 2D) at ~5 m distance.
      let bestScore = -Infinity
      let mx = 0
      let mz = 0
      let nx = 0.7
      let nz = 0.7
      const pts = vol.outerContour
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]
        const b = pts[(i + 1) % pts.length]
        const dx = b[0] - a[0]
        const dy = b[1] - a[1]
        const len = Math.hypot(dx, dy)
        if (len < 1.5) continue
        const onx = dy / len
        const onz = dx / len
        const midX = (a[0] + b[0]) * 0.5
        const midZ = -((a[1] + b[1]) * 0.5)
        const score = (onx + onz) * 10 + midX + midZ
        if (score > bestScore) {
          bestScore = score
          mx = midX
          mz = midZ
          nx = onx
          nz = onz
        }
      }
      const targetY = vol.height + 1.05
      camera.position.set(mx + nx * 4.4, targetY + 2.4, mz + nz * 4.4)
      controls.target.set(mx - nx * 0.6, targetY, mz - nz * 0.6)
      controls.update()
      return
    }
  } else if (closeupParam === 'flat') {
    // Prefer framing a flat-roof prop (`rflat_s` skylight/HVAC pad) alongside the shell membrane at ~5 m.
    const roofProp = res.placements.find((p) => p.tags?.includes('prop') && p.tags?.includes('roof'))
    if (roofProp) {
      const [px, py, pz] = roofProp.position
      camera.position.set(px + 3.2, py + 2.5, pz + 3.0)
      controls.target.set(px, py + 0.25, pz)
      controls.update()
      return
    }
    const flatVols = res.payload.building.volumes.filter((v) => !v.isOpen && v.floors > 0 && v.roofStyle === 'flat')
    const vol = flatVols.sort((a, b) => b.outerContour.length - a.outerContour.length || b.height - a.height)[0]
    if (vol && vol.outerContour.length >= 3) {
      let cx = 0
      let cy = 0
      for (const p of vol.outerContour) {
        cx += p[0] / vol.outerContour.length
        cy += p[1] / vol.outerContour.length
      }
      const tx = cx
      const tz = -cy
      const ty = vol.height + 0.12
      camera.position.set(tx + 3.1, ty + 2.7, tz + 2.8)
      controls.target.set(tx, ty, tz)
      controls.update()
      return
    }
  }
  const [minX, minY, maxX, maxY] = res.payload.embedded.bounds2D
  const span = Math.max(14, Math.hypot(maxX - minX, maxY - minY))
  const maxH = res.payload.building.volumes.reduce((m, v) => Math.max(m, v.height), 9)
  const dist = Math.max(26, span * 1.18 + maxH * 0.65)
  camera.position.set(dist * 0.72, Math.max(18, maxH * 1.15 + dist * 0.36), dist * 0.76)
  controls.target.set(0, maxH * 0.42, 0)
  controls.update()
}
frameCameraToModel()

const hud = document.getElementById('hud') as HTMLElement
const refreshHud = () => {
  const s = model.stats()
  const assetLabel = usedFallback ? 'synthetic architectural kit' : '/assets/wfc/tileset.json (real GLBs)'
  hud.textContent = [
    `threejs-wave-function-collapse · grid-free graph grammar (${activePreset})`,
    `assets: ${assetLabel} · palette: ${s.materialVariant} · status: ${s.status}`,
    `grammar: ${s.primitives} half-edge primitives → ${s.grammarRules} auto rules · seed ${activeSeed}`,
    `graph: ${s.vertices} verts · ${s.halfEdges} half-edges · ${s.boundedFaces} faces · null-space dim ${s.nullSpaceDim}`,
    `solve: ${s.solveMs.toFixed(2)} ms · steps ${s.steps} · geo samples ${s.geometrySamples} · curved ${activeCurvedMode} · morph ${activeMorph.toFixed(2)}`,
    `placements: ${s.placements} · draw calls ${s.drawCalls} · instances ${s.instances}`
  ].join('\n')
}
refreshHud()

const switchPreset = (preset: ArchitecturalExamplePreset) => {
  activePreset = preset
  const prevLibrary = model.library
  const prevCatalog = model.options.decorationCatalog
  const prevFallback = usedFallback
  scene.remove(model.object)
  // Reuse already-loaded AssetLibrary across preset switches (instant, zero re-fetching!).
  const nextModel = new GraphGrammarModel(
    getGrammar(activePreset),
    prevLibrary,
    { ...buildModelOptions(), decorationCatalog: prevCatalog },
    undefined,
    false,
    prevFallback
  )
  // Dispose previous shell/view without disposing shared library by temporarily replacing model.
  model.object.clear()
  model.view.dispose()
  model = nextModel
  scene.add(model.object)
  frameCameraToModel()
  refreshHud()
}

// Wire toolbar controls.
const presetSelect = document.getElementById('preset-select') as HTMLSelectElement
presetSelect.value = activePreset
presetSelect.addEventListener('change', () => {
  switchPreset(presetSelect.value as ArchitecturalExamplePreset)
})

const curvedSelect = document.getElementById('curved-select') as HTMLSelectElement
curvedSelect.value = activeCurvedMode
curvedSelect.addEventListener('change', () => {
  activeCurvedMode = curvedSelect.value as 'none' | 'exterior' | 'all'
  model.set({
    curvedEdges: {
      mode: activeCurvedMode,
      curvature: 0.16,
      segments: 6,
      directionBias: 1
    }
  })
  refreshHud()
})

const morphSlider = document.getElementById('morph-slider') as HTMLInputElement
morphSlider.value = String(activeMorph)
morphSlider.addEventListener('input', () => {
  activeMorph = Number(morphSlider.value)
  model.set({ parallelMorph: activeMorph })
  refreshHud()
})

const stepsSlider = document.getElementById('steps-slider') as HTMLInputElement
stepsSlider.value = String(activeSteps)
stepsSlider.addEventListener('input', () => {
  activeSteps = Number(stepsSlider.value)
  model.set({ targetSteps: activeSteps })
  frameCameraToModel()
  refreshHud()
})

const btnReseed = document.getElementById('btn-reseed') as HTMLButtonElement
btnReseed.addEventListener('click', () => {
  activeSeed += 1
  model.set({ seed: activeSeed })
  frameCameraToModel()
  refreshHud()
})

const btnOverlay = document.getElementById('btn-overlay') as HTMLButtonElement
btnOverlay.classList.toggle('active', showOverlay)
btnOverlay.addEventListener('click', () => {
  showOverlay = !showOverlay
  btnOverlay.classList.toggle('active', showOverlay)
  model.set({ showGraphOverlay: showOverlay })
  refreshHud()
})

const btnDecor = document.getElementById('btn-decor') as HTMLButtonElement
btnDecor.classList.toggle('active', showDecorations)
btnDecor.addEventListener('click', () => {
  showDecorations = !showDecorations
  btnDecor.classList.toggle('active', showDecorations)
  model.set({ showDecorations })
  refreshHud()
})

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

addEventListener('beforeunload', () => {
  model.dispose()
  groundGeo.dispose()
  groundMat.dispose()
  ringGeo.dispose()
  ringMat.dispose()
})

renderer.setAnimationLoop(() => {
  controls.update()
  model.update()
  renderer.render(scene, camera)
})
