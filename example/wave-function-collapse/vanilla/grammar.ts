import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { clamp, float, vec3 } from 'three/tsl'
import {
  Sky,
  applyContactAO,
  configureDirectionalShadow,
  createContactShadowDecal,
  specularAARoughnessNode,
  worldMicroReliefNode
} from 'threejs-sky'
import {
  EQUINOX_DATE,
  applyCleanChromeFromSearch,
  createPlazaGroundMaterial,
  equinoxSunLongitude,
  installDemoShot,
  setSkySunAngles
} from '../../shared/shared'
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
const isClean = applyCleanChromeFromSearch()
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  forceWebGL: params.has('webgl')
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 0.96
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.25, 2500)
camera.position.set(34, 24, 36)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.target.set(0, 6, 0)
controls.update()

const sky = await Sky.create({
  renderer,
  scene,
  camera,
  clock: { date: EQUINOX_DATE, paused: true },
  observer: { latitude: 0, longitude: 0 },
  clouds: { enabled: true, coverage: 0.34, density: 0.78 },
  lighting: {
    shadows: true,
    lightDistance: 120,
    sunIntensity: 3.35,
    environmentIntensity: 0.56,
    environmentFacesPerFrame: 6,
    fog: true,
    fogDensity: 0.0026,
    autoExposure: false
  }
})
const sunLon = equinoxSunLongitude(sky)
const setSun = (elevationDeg: number, azimuthDeg: number) => {
  setSkySunAngles(sky, elevationDeg, azimuthDeg, sunLon)
  sky.update(0)
}
setSun(27, 122)
configureDirectionalShadow(sky.sun, { range: 38, mapSize: 2048, near: 2, far: 260, radius: 2 })

// Textured ashlar travertine/limestone plaza ground plane blending into atmospheric horizon haze.
const groundGeo = new THREE.PlaneGeometry(360, 360)
const groundMat = createPlazaGroundMaterial({ tileScale: 1.3 })
const ground = new THREE.Mesh(groundGeo, groundMat)
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)

function createSiteNodeMaterial(
  baseHex: string,
  roughness: number,
  metalness: number,
  options: {
    macroScale: number
    grainScale: number
    albedoContrast: number
    roughnessContrast: number
    aoHeight: number
    aoStrength: number
  }
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ color: baseHex, roughness, metalness })
  const base = vec3(mat.color.r, mat.color.g, mat.color.b)
  const relief = worldMicroReliefNode({
    macroScale: options.macroScale,
    grainScale: options.grainScale,
    albedoContrast: options.albedoContrast,
    roughnessContrast: options.roughnessContrast,
    fadeStart: 16,
    fadeEnd: 120
  })
  mat.colorNode = base.mul(relief.albedoMod) as unknown as THREE.Node<'color'>
  mat.roughnessNode = specularAARoughnessNode(clamp(float(roughness).add(relief.roughnessMod), 0.25, 0.98), 0.4)
  applyContactAO(mat, {
    space: 'world',
    baseY: 0,
    height: options.aoHeight,
    strength: options.aoStrength,
    creviceStrength: 0.22,
    floor: 0.42
  })
  return mat
}

const curbMat = createSiteNodeMaterial('#8a857c', 0.84, 0.04, {
  macroScale: 0.5,
  grainScale: 9.0,
  albedoContrast: 0.12,
  roughnessContrast: 0.08,
  aoHeight: 0.4,
  aoStrength: 0.35
})
const soilMat = createSiteNodeMaterial('#36291e', 0.95, 0.0, {
  macroScale: 0.9,
  grainScale: 16.0,
  albedoContrast: 0.16,
  roughnessContrast: 0.06,
  aoHeight: 0.25,
  aoStrength: 0.3
})
const foliageMat = createSiteNodeMaterial('#3f5832', 0.86, 0.0, {
  macroScale: 1.1,
  grainScale: 14.0,
  albedoContrast: 0.18,
  roughnessContrast: 0.08,
  aoHeight: 0.65,
  aoStrength: 0.32
})

const siteGroup = new THREE.Group()
siteGroup.name = 'PlazaGrounding'
scene.add(siteGroup)
let siteGeometries: THREE.BufferGeometry[] = []
let siteMaterials: THREE.Material[] = []

// Subtle radial compass ring on the plaza to highlight continuous non-orthogonal building angles (hidden in `?clean`).
const ringGeo = new THREE.RingGeometry(24.0, 24.16, 72)
ringGeo.rotateX(-Math.PI / 2)
const ringMat = new THREE.MeshStandardNodeMaterial({ color: '#6b7075', roughness: 0.92 })
const ringMesh = new THREE.Mesh(ringGeo, ringMat)
ringMesh.position.y = 0.015
ringMesh.receiveShadow = true
ringMesh.visible = !isClean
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

const clearSiteGrounding = () => {
  siteGroup.clear()
  for (const g of siteGeometries) g.dispose()
  for (const m of siteMaterials) m.dispose()
  siteGeometries = []
  siteMaterials = []
}

const rebuildSiteGrounding = () => {
  clearSiteGrounding()
  const res = model.result
  if (!res) return
  const [minX, minY, maxX, maxY] = res.payload.embedded.bounds2D
  // `toWorld3D` maps 2D `(x, y)` -> `(x, h, -y)`, so 3D Z center negates the 2D Y center.
  const cx = (minX + maxX) * 0.5
  const cz = -(minY + maxY) * 0.5
  const spanX = Math.max(6, maxX - minX)
  const spanZ = Math.max(6, maxY - minY)
  const maxH = res.payload.building.volumes.reduce((m, v) => Math.max(m, v.height), 9)

  // Soft contact shadow decal anchoring the building base into the stone plaza.
  const decal = createContactShadowDecal({
    width: spanX * 1.18 + 1.8,
    depth: spanZ * 1.18 + 1.8,
    opacity: 0.46,
    softness: 0.54,
    yOffset: 0.014,
    shadowColor: '#0d121a'
  })
  decal.position.set(cx, 0.014, cz)
  siteGroup.add(decal)
  siteGeometries.push(decal.geometry)
  if (!Array.isArray(decal.material)) siteMaterials.push(decal.material)

  // Dressed granite perimeter curb apron with an open civic front entrance gap on +Z.
  const margin = 2.6
  const halfW = spanX * 0.5 + margin
  const halfD = spanZ * 0.5 + margin
  const curbH = 0.22
  const curbT = 0.42
  const entryGap = Math.min(spanX * 0.45, 4.4)
  const frontRun = Math.max(0.8, halfW - entryGap * 0.5)

  const addCurb = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const geo = new THREE.BoxGeometry(w, h, d)
    siteGeometries.push(geo)
    const mesh = new THREE.Mesh(geo, curbMat)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    siteGroup.add(mesh)
  }

  // North, West, and East perimeter curbs.
  addCurb(halfW * 2 + curbT, curbH, curbT, cx, curbH * 0.5, cz - halfD)
  addCurb(curbT, curbH, halfD * 2 - curbT, cx - halfW, curbH * 0.5, cz)
  addCurb(curbT, curbH, halfD * 2 - curbT, cx + halfW, curbH * 0.5, cz)
  // Front (+Z) split apron flanking the civic entry opening + low entry bollards.
  addCurb(frontRun, curbH, curbT, cx - (halfW - frontRun * 0.5 + curbT * 0.5), curbH * 0.5, cz + halfD)
  addCurb(frontRun, curbH, curbT, cx + (halfW - frontRun * 0.5 + curbT * 0.5), curbH * 0.5, cz + halfD)
  for (const side of [-1, 1]) {
    addCurb(0.36, 0.72, 0.36, cx + side * (entryGap * 0.5 + 0.35), 0.36, cz + halfD)
  }

  // Four carved corner stone planters with dark garden soil and sculpted multi-lobe boxwood shrubs.
  const planterGeo = new THREE.BoxGeometry(1.45, 0.48, 1.45)
  const soilGeo = new THREE.BoxGeometry(1.16, 0.08, 1.16)
  const bushGeo = new THREE.IcosahedronGeometry(0.46, 2)
  siteGeometries.push(planterGeo, soilGeo, bushGeo)

  const insetX = Math.max(2.2, halfW - 1.15)
  const insetZ = Math.max(2.2, halfD - 1.15)
  const lobes: readonly (readonly [number, number, number, number])[] = [
    [0, 0.76, 0, 1.0],
    [-0.24, 0.66, 0.16, 0.72],
    [0.24, 0.68, -0.14, 0.74]
  ]
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = cx + sx * insetX
      const pz = cz + sz * insetZ
      const box = new THREE.Mesh(planterGeo, curbMat)
      box.position.set(px, 0.24, pz)
      box.castShadow = true
      box.receiveShadow = true
      const soil = new THREE.Mesh(soilGeo, soilMat)
      soil.position.set(px, 0.46, pz)
      soil.receiveShadow = true
      siteGroup.add(box, soil)
      for (const [ox, oy, oz, sc] of lobes) {
        const bush = new THREE.Mesh(bushGeo, foliageMat)
        bush.position.set(px + ox, oy, pz + oz)
        bush.scale.set(sc, sc * 0.88, sc)
        bush.castShadow = true
        bush.receiveShadow = true
        siteGroup.add(bush)
      }
    }
  }

  const ringRadius = Math.max(22, Math.hypot(halfW, halfD) + 5.5)
  ringMesh.position.set(cx, 0.015, cz)
  ringMesh.scale.setScalar(ringRadius / 24)
  ringMesh.visible = !isClean

  const shadowRange = Math.max(26, Math.max(spanX, spanZ) * 0.78 + maxH * 0.7 + 6)
  configureDirectionalShadow(sky.sun, { range: shadowRange, mapSize: 2048, near: 2, far: 280, radius: 2 })
}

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
  const cx = (minX + maxX) * 0.5
  const cz = -(minY + maxY) * 0.5
  const span = Math.max(14, Math.hypot(maxX - minX, maxY - minY))
  const maxH = res.payload.building.volumes.reduce((m, v) => Math.max(m, v.height), 9)
  const dist = Math.max(26, span * 1.18 + maxH * 0.65)
  camera.position.set(cx + dist * 0.72, Math.max(18, maxH * 1.15 + dist * 0.36), cz + dist * 0.76)
  controls.target.set(cx, maxH * 0.42, cz)
  controls.update()
  rebuildSiteGrounding()
  sky.follow(controls.target)
  sky.update(0)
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
  rebuildSiteGrounding()
  refreshHud()
})

const morphSlider = document.getElementById('morph-slider') as HTMLInputElement
morphSlider.value = String(activeMorph)
morphSlider.addEventListener('input', () => {
  activeMorph = Number(morphSlider.value)
  model.set({ parallelMorph: activeMorph })
  rebuildSiteGrounding()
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
  clearSiteGrounding()
  model.dispose()
  sky.dispose()
  groundGeo.dispose()
  groundMat.dispose()
  curbMat.dispose()
  soilMat.dispose()
  foliageMat.dispose()
  ringGeo.dispose()
  ringMat.dispose()
})

installDemoShot(() => ({
  camera,
  controls,
  scene,
  renderer,
  setSun,
  follow: (target) => {
    if (target) sky.follow(target)
    sky.update(0)
  },
  extras: { model, sky }
}))

renderer.setAnimationLoop(() => {
  controls.update()
  model.update()
  sky.follow(controls.target)
  sky.update(0)
  renderer.render(scene, camera)
})
