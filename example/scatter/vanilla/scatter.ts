import * as THREE from 'three/webgpu'
import { createSample } from 'threejs-biomes'
import { Grass, presets as grassPresets, type PresetName } from 'threejs-grass'
import { Scatter, disposeLayers, type ScatterLayer } from 'threejs-scatter'
import {
  createBarkMaterial,
  createFruitMaterial,
  createLeafMaterial,
  createRockMaterial,
  createVegetationLayers,
  generateRock,
  generateTree,
  rocks,
  setTreeEnvironment,
  species,
  treeUniforms,
  type SpeciesName,
  type VegetationSpecies
} from 'threejs-trees'
import { patch } from '../../shared/options-gui'
import { classOf, createPanel, type PanelClass } from '../../shared/panel'
import { globeDrop } from '../../shared/globe'
import {
  createDemoWorld,
  createGroundMaterial,
  getDemoLoader,
  keepAboveGround,
  warmGrassAsync,
  yieldToMain,
  yieldToPaint
} from '../../shared/shared'

const params = new URLSearchParams(location.search)
const lineup = params.has('lineup')
const hud = document.getElementById('hud')!
const demoLoader = getDemoLoader()
const floraTask = demoLoader.task(
  lineup ? 'lineup' : 'flora',
  50,
  lineup ? 'Waiting to build species lineup…' : 'Waiting to build biome flora…'
)
const env = await createDemoWorld({
  omit: lineup
    ? ['scatter', 'trees', 'grass', 'props', 'vehicles', 'water']
    : ['scatter', 'trees', 'grass', 'props', 'vehicles'],
  bloom: false,
  water: { riverMaxDistance: 1200 },
  loading: { taskId: 'world', weight: 50 },
  terrainWarmupMs: 250,
  flatPad: lineup ? { radius: 220, falloff: 220, elevation: -0.06 } : undefined,
  terrain: lineup
    ? undefined
    : {
        buildBudget: 10,
        jobsPerWorker: 4,
        castShadow: false,
        material: { detail: 1.3, detailScale: 1.5, bump: 1.35, detailDistance: 260 }
      },
  groundClearance: 1
})
const { renderer, scene, camera } = env
const controls = env.controls!
const height = lineup ? () => 0 : env.height

let ground: THREE.Mesh | null = null
if (lineup) {
  ground = new THREE.Mesh(
    new THREE.PlaneGeometry(360, 360).rotateX(-Math.PI / 2),
    createGroundMaterial(undefined, treeUniforms)
  )
  ground.receiveShadow = true
  scene.add(ground)
}

const SMALL_FLORA_RE =
  /^(?:fern|shrub|sagebrush|rabbitbrush|creosote|yucca|savannahGrass|bunchgrass|rock|boulder)(?:#|$)/
const TALL_TREE_RE =
  /^(?!fern(?:#|$)|shrub(?:#|$)|sagebrush(?:#|$)|rabbitbrush(?:#|$)|creosote(?:#|$)|yucca(?:#|$)|savannahGrass(?:#|$)|bunchgrass(?:#|$)|rock(?:#|$)|boulder(?:#|$)).*/

let scatter: Scatter | null = null
let grass: Grass | null = null
let vegetation: PanelClass | null = null

const camParam = params.get('cam')?.split(',').map(Number)
const hasCamOverride = camParam?.length === 6 && camParam.every(Number.isFinite)

function resolveCamOverride(vals: number[]): { pos: [number, number, number]; target: [number, number, number] } {
  const [cx, cy, cz, tx, ty, tz] = vals
  if (lineup) return { pos: [cx, cy, cz], target: [tx, ty, tz] }
  const hCam = height(cx, cz)
  const hTgt = height(tx, tz)
  // Legacy screenshots pass height-above-ground (e.g. cam=14,3.4,24,0,4,0) while world terrain sits around y ≈ 18 m.
  const absY = cy < hCam + 0.5 ? hCam + cy : cy
  const absTy = ty < hTgt + 0.5 ? hTgt + ty : ty
  return { pos: [cx, absY, cz], target: [tx, absTy, tz] }
}

function distToSegmentXZ(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax
  const abz = bz - az
  const len2 = abx * abx + abz * abz
  if (len2 < 1e-6) return Math.hypot(px - ax, pz - az)
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / len2))
  return Math.hypot(px - (ax + t * abx), pz - (az + t * abz))
}

if (lineup) {
  // Every species in a row (plus rocks), for inspecting the presets.
  const names = Object.keys(species) as SpeciesName[]
  const rockList = Object.values(rocks)
  const totalItems = Math.max(1, names.length + rockList.length)
  let x = 0
  let sliceStart = performance.now()
  for (let idx = 0; idx < names.length; idx++) {
    const name = names[idx]
    floraTask.update(idx / totalItems, `Generating ${name} preset (${idx + 1}/${names.length})…`)
    const p = species[name]
    const tree = generateTree(p, 1)
    const width = tree.bounds.max.x - tree.bounds.min.x
    x += width / 2 + 2
    // One single-material mesh per part: a material array would share one shadow render object between parts.
    const plant = new THREE.Group()
    const materials = [createBarkMaterial(p), createLeafMaterial(p), createFruitMaterial(p)]
    ;[tree.trunk, tree.leaves, tree.fruit].forEach((g, i) => {
      if (!g) return
      const part = new THREE.Mesh(g, materials[i])
      part.castShadow = part.receiveShadow = true
      plant.add(part)
    })
    plant.position.set(x, 0, 0)
    scene.add(plant)
    x += width / 2 + 2
    if (performance.now() - sliceStart >= 12) {
      await yieldToMain()
      sliceStart = performance.now()
    }
  }
  let rx = 0
  for (let idx = 0; idx < rockList.length; idx++) {
    const p = rockList[idx]
    floraTask.update((names.length + idx) / totalItems, `Generating rock presets (${idx + 1}/${rockList.length})…`)
    rx += p.size + 2
    const rock = new THREE.Mesh(generateRock(p, 3), createRockMaterial())
    rock.position.set(rx, 0, 18)
    rock.castShadow = rock.receiveShadow = true
    scene.add(rock)
    if (performance.now() - sliceStart >= 12) {
      await yieldToMain()
      sliceStart = performance.now()
    }
  }
  floraTask.done('Species lineup ready')
  camera.position.set(x / 2, 30, 90)
  controls.target.set(x / 2, 10, 0)
  if (hasCamOverride) {
    const resolved = resolveCamOverride(camParam!)
    camera.position.set(...resolved.pos)
    controls.target.set(...resolved.target)
  }
} else {
  const world = env.world!
  const set: VegetationSpecies[] = [
    // Mixed temperate broadleaf & conifer woodland
    {
      name: 'oak',
      density: 0.34,
      variants: 1,
      group: 'broadleaf',
      cluster: { scale: 120, threshold: 0.44, strength: 0.85 }
    },
    {
      name: 'beech',
      density: 0.24,
      variants: 1,
      group: 'broadleaf',
      cluster: { scale: 120, threshold: 0.46, strength: 0.85 }
    },
    {
      name: 'birch',
      density: 0.2,
      variants: 1,
      group: 'broadleaf',
      cluster: { scale: 95, threshold: 0.48, strength: 0.8 }
    },
    {
      name: 'cottonwood',
      density: 0.24,
      variants: 1,
      group: 'broadleaf',
      maxSlope: 0.6,
      cluster: { scale: 105, threshold: 0.44, strength: 0.8 }
    },
    {
      name: 'spruce',
      density: 0.52,
      variants: 1,
      group: 'conifer',
      cluster: { scale: 150, threshold: 0.5, strength: 0.9 }
    },
    // Utah / semi-arid pinyon-juniper & scrub-oak woodland
    {
      name: 'pinyon',
      density: 0.32,
      variants: 1,
      group: 'aridWoodland',
      maxSlope: 0.75,
      cluster: { scale: 95, threshold: 0.44, strength: 0.78 }
    },
    {
      name: 'juniper',
      density: 0.36,
      variants: 1,
      group: 'aridWoodland',
      maxSlope: 0.75,
      cluster: { scale: 85, threshold: 0.42, strength: 0.76 }
    },
    {
      name: 'scrubOak',
      density: 0.28,
      variants: 1,
      group: 'aridWoodland',
      maxSlope: 0.75,
      cluster: { scale: 78, threshold: 0.44, strength: 0.76 }
    },
    // Plains & Utah steppe shrubs
    {
      name: 'sagebrush',
      density: 0.42,
      variants: 1,
      group: 'shrub',
      spacing: 2.8,
      maxSlope: 0.8,
      cluster: { scale: 52, threshold: 0.38, strength: 0.72 }
    },
    {
      name: 'rabbitbrush',
      density: 0.32,
      variants: 1,
      group: 'shrub',
      spacing: 2.8,
      maxSlope: 0.8,
      cluster: { scale: 45, threshold: 0.42, strength: 0.7 }
    },
    {
      name: 'creosote',
      density: 0.18,
      variants: 1,
      group: 'shrub',
      spacing: 3.2,
      maxSlope: 0.8,
      cluster: { scale: 50, threshold: 0.46, strength: 0.7 }
    },
    {
      name: 'yucca',
      density: 0.18,
      variants: 1,
      group: 'shrub',
      spacing: 3.0,
      maxSlope: 0.8,
      cluster: { scale: 44, threshold: 0.46, strength: 0.7 }
    },
    {
      name: 'shrub',
      density: 0.24,
      variants: 1,
      group: 'shrub',
      spacing: 2.8,
      cluster: { scale: 40, threshold: 0.48, strength: 0.7 }
    },
    // Understory ferns & Plains/Utah bunchgrasses
    {
      name: 'fern',
      density: 0.42,
      variants: 1,
      group: 'understory',
      spacing: 2.0,
      cluster: { scale: 26, threshold: 0.44, strength: 0.78 }
    },
    {
      name: 'savannahGrass',
      density: 0.4,
      variants: 1,
      group: 'understory',
      spacing: 2.0,
      maxSlope: 0.82,
      cluster: { scale: 32, threshold: 0.4, strength: 0.72 }
    },
    {
      name: 'bunchgrass',
      density: 0.46,
      variants: 1,
      group: 'understory',
      spacing: 2.0,
      maxSlope: 0.85,
      cluster: { scale: 28, threshold: 0.38, strength: 0.7 }
    },
    // Geological boulders & rocks
    { name: 'boulder', density: 0.16, variants: 1 },
    { name: 'rock', density: 0.22, variants: 1 }
  ]

  const bestSpecies: Record<string, number> = {}
  for (const b of world.options.biomes) {
    for (const entry of b.scatter) {
      bestSpecies[entry.species] = Math.max(bestSpecies[entry.species] ?? 0, entry.probability)
    }
  }

  const sightClearance = {
    camX: 87,
    camZ: 21,
    corridorEndX: 87 - Math.SQRT1_2 * 34,
    corridorEndZ: 21 + Math.SQRT1_2 * 34,
    tallRadius: 15,
    smallRadius: 5,
    corridorRadius: 9.5
  }
  if (hasCamOverride) {
    const resolved = resolveCamOverride(camParam!)
    const dx = resolved.target[0] - resolved.pos[0]
    const dz = resolved.target[2] - resolved.pos[2]
    const len = Math.hypot(dx, dz) || 1
    sightClearance.camX = resolved.pos[0]
    sightClearance.camZ = resolved.pos[2]
    sightClearance.corridorEndX = resolved.pos[0] + (dx / len) * 11
    sightClearance.corridorEndZ = resolved.pos[2] + (dz / len) * 11
    sightClearance.tallRadius = 6.5
    sightClearance.smallRadius = 4.2
    sightClearance.corridorRadius = 2.6
  }

  const vegSample = createSample(8)
  const checkSample = createSample(8)
  let lastVegX = NaN
  let lastVegZ = NaN
  const sampleVegPoint = (x: number, z: number) => {
    if (x !== lastVegX || z !== lastVegZ) {
      lastVegX = x
      lastVegZ = z
      world.sample(x, z, vegSample)
    }
    return vegSample
  }
  const isWaterSafe = (x: number, z: number, bufferM: number, minAboveSea: number, minAboveWater: number): boolean => {
    sampleVegPoint(x, z)
    const localSea = world.options.seaLevel - globeDrop(x, z)
    if (vegSample.elevation < localSea + minAboveSea) return false
    if (!Number.isNaN(vegSample.waterLevel) && vegSample.elevation <= vegSample.waterLevel + minAboveWater) return false
    if (vegSample.river > 0.22) return false
    if (vegSample.temperature < world.options.ground.snowTemperature) return false
    if (vegSample.elevation > localSea + 4.5 && Number.isNaN(vegSample.waterLevel) && vegSample.river < 0.02) {
      return true
    }
    if (bufferM > 0) {
      for (const [ox, oz] of [
        [bufferM, 0],
        [-bufferM, 0],
        [0, bufferM],
        [0, -bufferM]
      ]) {
        world.sample(x + ox, z + oz, checkSample)
        const nSea = world.options.seaLevel - globeDrop(x + ox, z + oz)
        if (checkSample.elevation < nSea + minAboveSea * 0.8) return false
        if (!Number.isNaN(checkSample.waterLevel) && checkSample.elevation <= checkSample.waterLevel + minAboveWater)
          return false
        if (checkSample.river > 0.25) return false
      }
    }
    return true
  }

  const vegDensity = (name: string, x: number, z: number): number => {
    const isSmall = SMALL_FLORA_RE.test(name)
    const distCam = Math.hypot(x - sightClearance.camX, z - sightClearance.camZ)
    if (distCam < sightClearance.smallRadius) return 0
    if (!isSmall && distCam < sightClearance.tallRadius) return 0
    const distCorridor = distToSegmentXZ(
      x,
      z,
      sightClearance.camX,
      sightClearance.camZ,
      sightClearance.corridorEndX,
      sightClearance.corridorEndZ
    )
    if (!isSmall && distCorridor < sightClearance.corridorRadius) return 0
    if (hasCamOverride && isSmall && distCorridor < 2.1) return 0

    if (!isWaterSafe(x, z, isSmall ? 1.0 : 2.2, isSmall ? 0.65 : 1.0, isSmall ? 0.5 : 0.7)) return 0

    // `isWaterSafe` already filled `vegSample` for `(x, z)`
    let biomeW = 0
    for (let k = 0; k < vegSample.count; k++) {
      const entry = world.options.biomes[vegSample.biomes[k]]?.scatter.find((item) => item.species === name)
      if (entry) biomeW += vegSample.weights[k] * entry.probability
    }
    const baseBiome = biomeW > 0 ? Math.min(1, biomeW / (bestSpecies[name] || 1)) : 0
    const moist = THREE.MathUtils.clamp((vegSample.moisture - 0.15) / 0.65, 0, 1)
    const arid = 1 - moist
    const elevAboveSea = vegSample.elevation - (world.options.seaLevel - globeDrop(x, z))
    const upland = THREE.MathUtils.smoothstep(elevAboveSea, 10, 42)
    const lowland = THREE.MathUtils.smoothstep(28, 6, elevAboveSea)

    if (name === 'oak' || name === 'beech' || name === 'birch') {
      return Math.max(baseBiome * 0.85, 0.22 + 0.38 * moist)
    }
    if (name === 'spruce') {
      return Math.max(baseBiome * 0.9, 0.18 + 0.42 * upland + 0.22 * moist)
    }
    if (name === 'cottonwood') {
      return Math.max(baseBiome, 0.14 + 0.28 * lowland + 0.2 * vegSample.valley)
    }
    if (name === 'pinyon' || name === 'juniper' || name === 'scrubOak') {
      return Math.max(baseBiome, 0.16 + 0.36 * arid + 0.22 * upland)
    }
    if (name === 'sagebrush' || name === 'rabbitbrush' || name === 'bunchgrass' || name === 'savannahGrass') {
      return Math.max(baseBiome, 0.26 + 0.44 * arid)
    }
    if (name === 'creosote' || name === 'yucca') {
      return Math.max(baseBiome, 0.12 + 0.34 * arid * THREE.MathUtils.smoothstep(vegSample.temperature, 11, 22))
    }
    if (name === 'fern' || name === 'shrub') {
      return Math.max(baseBiome, 0.24 + 0.36 * moist)
    }
    return Math.max(baseBiome, 0.35)
  }

  // Every createVegetationLayers option in the panel; a change regenerates (and re-bakes) all layers.
  const veg = {
    seed: 3,
    variants: 1,
    simplifiedDetail: 0.25,
    castShadow: true,
    impostors: !params.has('noimpostors'),
    // 512 / 4 = 128 px per view: same 16-view bake as before, 4× the texels per view.
    impostor: { mode: 'octahedral', frames: 4, size: 512, hemisphere: true, alphaTest: 0.5 },
    density: Object.fromEntries(set.map((s) => [s.name, s.density])) as Record<string, number>
  }
  const build = async (reportInitial = false) => {
    const t = performance.now()
    const layers = await createVegetationLayers({
      species: set.map((s) => ({ ...s, variants: s.variants ?? veg.variants, density: veg.density[s.name] })),
      variants: veg.variants,
      seed: veg.seed,
      simplifiedDetail: veg.simplifiedDetail,
      castShadow: veg.castShadow,
      renderer: veg.impostors ? renderer : null,
      lodDistances: [45, 115, 340],
      impostor: veg.impostor as VegetationImpostor,
      density: vegDensity,
      onProgress: reportInitial
        ? (done, total, detail) => floraTask.update((total > 0 ? done / total : 1) * 0.7, detail)
        : undefined
    })
    console.log(`vegetation layers: ${(performance.now() - t).toFixed(0)} ms`)
    return layers
  }
  let layers: ScatterLayer[] = await build(true)
  scatter = await Scatter.createAsync({
    camera,
    scene,
    terrain: height,
    layers,
    seed: 3,
    maxDistance: 300,
    buildBudget: 2,
    warmupMs: 900,
    onProgress: (f, d) => floraTask.update(0.7 + f * 0.15, d)
  })
  if (hasCamOverride) {
    const resolved = resolveCamOverride(camParam!)
    camera.position.set(...resolved.pos)
    controls.target.set(...resolved.target)
  } else {
    const dirX = -Math.SQRT1_2
    const dirZ = Math.SQRT1_2
    const { x: camX, z: camZ } = findClearOverlook(scatter, 87, 21, dirX, dirZ)
    const targetX = camX + dirX * 115
    const targetZ = camZ + dirZ * 115
    sightClearance.camX = camX
    sightClearance.camZ = camZ
    sightClearance.corridorEndX = camX + dirX * 34
    sightClearance.corridorEndZ = camZ + dirZ * 34
    scatter.regenerate()
    for (let i = 0; i < 4; i++) {
      scatter.update(16)
      await yieldToMain()
    }
    camera.position.set(camX, height(camX, camZ) + 14, camZ)
    controls.target.set(targetX, height(targetX, targetZ) + 3.5, targetZ)
  }

  // View-safe ambient ground grass on bare slopes strictly above sea/water levels so boulders/rocks stay nestled
  // in organic tufts without blocking the overlook vista.
  const grassSample = createSample(8)
  let lastGrassX = NaN
  let lastGrassZ = NaN
  const sampleGrassCached = (x: number, z: number) => {
    if (x === lastGrassX && z === lastGrassZ) return grassSample
    lastGrassX = x
    lastGrassZ = z
    world.sample(x, z, grassSample)
    return grassSample
  }
  const grassTints = buildBiomeGrassTints(world, 'utahSteppe')
  const grassRgb: [number, number, number] = [1, 1, 1]
  const grassTerrain = (x: number, z: number): number => {
    const s = sampleGrassCached(x, z)
    const localSea = world.options.seaLevel - globeDrop(x, z)
    if (s.elevation < localSea + 0.65) return NaN
    if (!Number.isNaN(s.waterLevel) && s.elevation <= s.waterLevel + 0.55) return NaN
    if (s.river > 0.2) return NaN
    if (s.temperature < world.options.ground.snowTemperature) return NaN
    return s.elevation
  }
  const grassDensity = (x: number, z: number): number => {
    const s = sampleGrassCached(x, z)
    const localSea = world.options.seaLevel - globeDrop(x, z)
    if (s.elevation < localSea + 0.65) return 0
    if (!Number.isNaN(s.waterLevel) && s.elevation <= s.waterLevel + 0.55) return 0
    if (s.river > 0.2) return 0
    const seaFade = THREE.MathUtils.smoothstep(s.elevation, localSea + 0.65, localSea + 1.9)
    const waterFade = Number.isNaN(s.waterLevel)
      ? 1
      : THREE.MathUtils.smoothstep(s.elevation, s.waterLevel + 0.55, s.waterLevel + 1.4)
    const snowTemp = world.options.ground.snowTemperature
    const snowFade = THREE.MathUtils.smoothstep(s.temperature, snowTemp, snowTemp + 3.0)
    // Richer cover on sunlit grassland/steppe/shrubland slopes, lighter understory wisps in deep forest.
    let cov = 0.45
    for (let k = 0; k < s.count; k++) {
      const b = world.options.biomes[s.biomes[k]]
      if (b?.grass.preset) cov += s.weights[k] * b.grass.coverage * 0.45
    }
    return Math.min(1, cov * seaFade * waterFade * snowFade)
  }
  const grassColor = (x: number, z: number): [number, number, number] => {
    const s = sampleGrassCached(x, z)
    let r = 0
    let g = 0
    let b = 0
    let wSum = 0
    for (let k = 0; k < s.count; k++) {
      const idx = s.biomes[k]
      const w = s.weights[k]
      if (!world.options.biomes[idx]?.grass.preset) continue
      r += grassTints[idx * 3] * w
      g += grassTints[idx * 3 + 1] * w
      b += grassTints[idx * 3 + 2] * w
      wSum += w
    }
    if (wSum <= 1e-4) return [1, 1, 1]
    grassRgb[0] = r / wSum
    grassRgb[1] = g / wSum
    grassRgb[2] = b / wSum
    return grassRgb
  }
  grass = await Grass.create({
    camera,
    scene,
    renderer,
    frame: world.frame,
    origin: world.frame.origin,
    terrain: grassTerrain,
    sun: env.sun,
    preset: 'utahSteppe',
    detail: 'ambient',
    tileSize: 25,
    maxDistance: 95,
    maxBladeHeight: 0.3,
    cameraClearance: 2.6,
    minAltitude: world.options.seaLevel + 0.65,
    maxSlope: 0.85,
    density: grassDensity,
    sampleColor: grassColor,
    buildBudget: 2,
    onProgress: (f, d) => floraTask.update(0.85 + f * 0.15, d)
  })
  grass.setOrigin(world.frame.origin, world.frame)
  await warmGrassAsync(grass, 200)
  floraTask.done('Vegetation & scatter ready')

  let queue = Promise.resolve()
  let pending: ReturnType<typeof setTimeout> | undefined
  const rebuild = () => {
    clearTimeout(pending)
    pending = setTimeout(() => {
      queue = queue.then(async () => {
        hud.textContent = 'regenerating trees…'
        const next = await build()
        scatter!.set({ layers: next })
        disposeLayers(layers)
        layers = next
      })
    }, 300)
  }
  vegetation = {
    name: 'createVegetationLayers',
    target: veg,
    onChange: rebuild,
    ranges: {
      seed: [1, 100, 1],
      variants: [1, 6, 1],
      simplifiedDetail: [0.05, 1, 0.05],
      frames: [2, 16, 1],
      size: [128, 2048, 128],
      alphaTest: [0, 1, 0.01],
      ...Object.fromEntries(set.map((s) => [s.name, [0, 1, 0.01]]))
    },
    choices: { mode: ['octahedral', 'billboard'] }
  }
  addEventListener('beforeunload', () => {
    grass?.dispose()
    scatter?.dispose()
    disposeLayers(layers)
  })
}
type VegetationImpostor = NonNullable<Parameters<typeof createVegetationLayers>[0]['impostor']>

function buildBiomeGrassTints(world: NonNullable<typeof env.world>, basePreset: PresetName): Float32Array {
  const baseStyle = grassPresets[basePreset]
  const c0 = new THREE.Color(baseStyle.baseColor)
  const c1 = new THREE.Color(baseStyle.tipColor)
  const bm = [c0.r * 0.45 + c1.r * 0.55, c0.g * 0.45 + c1.g * 0.55, c0.b * 0.45 + c1.b * 0.55]
  const tints = new Float32Array(world.options.biomes.length * 3)
  const t0 = new THREE.Color()
  const t1 = new THREE.Color()
  const gTint = new THREE.Color()
  for (let i = 0; i < world.options.biomes.length; i++) {
    const b = world.options.biomes[i]
    const pName = (b.grass.preset && b.grass.preset in grassPresets ? b.grass.preset : basePreset) as PresetName
    const st = grassPresets[pName]
    t0.set(st.baseColor)
    t1.set(st.tipColor)
    gTint.set(b.groundTint)
    const tr = (t0.r * 0.45 + t1.r * 0.55) * 0.72 + bm[0] * gTint.r * 1.25 * 0.28
    const tg = (t0.g * 0.45 + t1.g * 0.55) * 0.72 + bm[1] * gTint.g * 1.25 * 0.28
    const tb = (t0.b * 0.45 + t1.b * 0.55) * 0.72 + bm[2] * gTint.b * 1.25 * 0.28
    tints[i * 3] = Math.min(1.45, Math.max(0.75, (tr + 0.03) / (bm[0] + 0.03)))
    tints[i * 3 + 1] = Math.min(1.45, Math.max(0.75, (tg + 0.03) / (bm[1] + 0.03)))
    tints[i * 3 + 2] = Math.min(1.45, Math.max(0.75, (tb + 0.03) / (bm[2] + 0.03)))
  }
  return tints
}

scatter?.update(14)
grass?.update(14)

/** Searches around an elevated ridge anchor until no tall tree disk clips the camera or immediate forward sightline. */
function findClearOverlook(
  scattered: Scatter,
  anchorX: number,
  anchorZ: number,
  dirX: number,
  dirZ: number
): { x: number; z: number } {
  const tall = scattered.query(anchorX, anchorZ, 48).filter((inst) => TALL_TREE_RE.test(inst.layer))
  let best: { x: number; z: number; score: number } = { x: anchorX, z: anchorZ, score: -Infinity }
  for (let r = 0; r <= 24; r += 4) {
    const steps = r === 0 ? 1 : 12
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2
      const cx = anchorX + Math.cos(a) * r
      const cz = anchorZ + Math.sin(a) * r
      const clear = tall.every((t) => {
        const dx = t.x - cx
        const dz = t.z - cz
        const d = Math.hypot(dx, dz)
        if (d < 15) return false
        return !(d < 36 && (dx * dirX + dz * dirZ) / Math.max(d, 1e-4) > 0.55)
      })
      if (clear) {
        const h = height(cx, cz)
        if (h > best.score) best = { x: cx, z: cz, score: h }
      }
    }
  }
  return { x: best.x, z: best.z }
}

const environment = {
  windStrength: 0.35,
  windSpeed: 1,
  wetness: 0,
  snow: 0,
  burn: 0,
  damage: 0,
  voxel: 0,
  voxelSize: 1
}
setTreeEnvironment(environment)
const unit: [number, number, number] = [0, 1, 0.01]
const classes: PanelClass[] = [
  {
    name: 'TreeEnvironment',
    target: environment,
    onChange: (path, value) => {
      const next = patch(path, value)
      setTreeEnvironment(next)
      if (path[0] === 'wetness' || path[0] === 'snow' || path[0] === 'burn' || path[0] === 'damage') {
        env.setWeather(next)
      }
    },
    ranges: {
      windStrength: [0, 1.5, 0.01],
      windSpeed: [0, 3, 0.01],
      wetness: unit,
      snow: unit,
      burn: unit,
      damage: unit,
      voxel: unit,
      voxelSize: [0.25, 8, 0.25]
    }
  }
]
if (vegetation) classes.push(vegetation)
const panelPackages = [{ name: 'threejs-trees', classes }]
if (scatter) {
  const { layers: _layers, ...settings } = scatter.settings
  panelPackages.unshift({
    name: 'threejs-scatter',
    classes: [
      classOf('Scatter', scatter, settings, {
        ranges: {
          seed: [1, 100, 1],
          tileSize: [16, 256, 8],
          maxDistance: [100, 2000, 10],
          buildBudget: [0.5, 20, 0.5],
          lodHysteresis: [0, 0.5, 0.01],
          refreshDistance: [0.1, 20, 0.1],
          voxel: [0, 1, 0.01],
          voxelSize: [0.25, 8, 0.25]
        }
      })
    ]
  })
}
const gui = createPanel(panelPackages)
const sunParams = { elevation: 28, azimuth: 50 }
const sandbox = gui.addFolder('sandbox')
sandbox.add(sunParams, 'elevation', 2, 85).onChange(() => env.setSun(sunParams.elevation, sunParams.azimuth))
sandbox.add(sunParams, 'azimuth', 0, 360).onChange(() => env.setSun(sunParams.elevation, sunParams.azimuth))

Object.assign(window, { demo: { scene, camera, controls, scatter, grass, renderer, setTreeEnvironment, env } })
let last = performance.now()
let fps = 60
if (demoLoader.visible && !demoLoader.failed) {
  demoLoader.set(0.98, 'Compiling WebGPU shaders…')
  await yieldToPaint()
}
renderer.setAnimationLoop(() => {
  const now = performance.now()
  const dt = Math.min(0.1, (now - last) / 1000)
  fps = fps * 0.95 + (1000 / Math.max(1, now - last)) * 0.05
  last = now
  env.update(dt)
  keepAboveGround(camera, height, 1)
  setTreeEnvironment({ sun: env.sun })
  scatter?.update()
  grass?.update()
  env.render()
  const s = scatter?.stats
  hud.textContent = s
    ? `${fps.toFixed(0)} fps · tiles ${s.tiles} · instances ${s.instances} · drawn ${s.visible} · meshes ${s.meshes}`
    : `${fps.toFixed(0)} fps · ${Object.keys(species).length} species, ${Object.keys(rocks).length} rocks`
})
