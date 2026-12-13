import * as THREE from 'three/webgpu'
import { CoverLattice, createSample, type World } from 'threejs-biomes'
import { SettlementLandUse } from 'threejs-city'
import { presets as grassPresets, type GrassInput, type PresetName } from 'threejs-grass'
import type { Scatter, ScatterStats } from 'threejs-scatter'
import {
  createBarkMaterial,
  createFruitMaterial,
  createLeafMaterial,
  createRockMaterial,
  createVegetationLayers,
  generateRock,
  generateTreeLevels,
  rocks,
  species,
  treeUniforms,
  type SpeciesName,
  type VegetationSpecies
} from 'threejs-trees'
import { globeDrop } from '../../shared/globe'
import type { DemoPackage, DemoWorldOptions } from '../../shared/demo-world'
import { createGroundMaterial, yieldToMain } from '../../shared/shared'
import { worldWorkers } from '../../shared/world-workers'

// Shared scene of the threejs-scatter sandboxes (scatter.ts and scatter-r3f.tsx): 18 tree, shrub, understory and
// rock species from threejs-trees streamed by threejs-scatter over the globe world, trees where the world's cover field
// puts forest (threejs-biomes `coverAt`), shrubs and rocks by biome, all kept off water, a clear overlook kept free of
// tall trees, and ambient biome-tinted threejs-grass. `?lineup` shows every species preset in a row instead;
// `?cam=x,y,z,tx,ty,tz` overrides the view; `?noimpostors` turns off impostor baking; `?treeline=°C` sets the world's
// treeline temperature (its mountains are below the default 2 °C treeline).

export type V3 = [number, number, number]
export type HeightFn = (x: number, z: number) => number

/** `createDemoWorld` / `<DemoWorld>` options of the sandbox (both take the same ones). */
export function worldOptions(lineup: boolean) {
  const treeline = Number(new URLSearchParams(globalThis.location?.search).get('treeline') ?? NaN)
  return {
    worldOptions: Number.isFinite(treeline) ? { rules: { treelineTemperature: treeline } } : undefined,
    omit: (lineup
      ? ['scatter', 'trees', 'grass', 'props', 'vehicles', 'water']
      : ['scatter', 'trees', 'grass', 'props', 'vehicles']) as DemoPackage[],
    bloom: false,
    water: { riverMaxDistance: 1200 },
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
  } satisfies Partial<DemoWorldOptions>
}

const SMALL_FLORA_RE =
  /^(?:fern|shrub|sagebrush|rabbitbrush|creosote|yucca|savannahGrass|bunchgrass|rock|boulder)(?:#|$)/
const TALL_TREE_RE =
  /^(?!fern(?:#|$)|shrub(?:#|$)|sagebrush(?:#|$)|rabbitbrush(?:#|$)|creosote(?:#|$)|yucca(?:#|$)|savannahGrass(?:#|$)|bunchgrass(?:#|$)|rock(?:#|$)|boulder(?:#|$)).*/

/** `?cam=x,y,z,tx,ty,tz`, resolved against the terrain, or null. */
export function camOverride(
  params: URLSearchParams,
  lineup: boolean,
  height: HeightFn
): { pos: V3; target: V3 } | null {
  const vals = params.get('cam')?.split(',').map(Number)
  if (!(vals?.length === 6 && vals.every(Number.isFinite))) return null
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

/** Every species in a row (plus rocks), for inspecting the presets. `width` is the row's length. */
export async function buildLineup(
  onProgress: (fraction: number, detail: string) => void
): Promise<{ group: THREE.Group; width: number }> {
  const group = new THREE.Group()
  const names = Object.keys(species) as SpeciesName[]
  const rockList = Object.values(rocks)
  const totalItems = Math.max(1, names.length + rockList.length)
  let x = 0
  let sliceStart = performance.now()
  // `?lineup=far`: each species' far mesh (T1) in the full mesh's place, for side-by-side shots.
  const far = new URLSearchParams(globalThis.location?.search).get('lineup') === 'far'
  for (let idx = 0; idx < names.length; idx++) {
    const name = names[idx]
    onProgress(idx / totalItems, `Generating ${name} preset (${idx + 1}/${names.length})…`)
    const p = species[name]
    const levels = generateTreeLevels(p, 1, far ? [1, { maxTriangles: 3000 }] : [1])
    const tree = levels[levels.length - 1]
    const width = levels[0].bounds.max.x - levels[0].bounds.min.x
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
    plant.name = name
    group.add(plant)
    x += width / 2 + 2
    if (performance.now() - sliceStart >= 12) {
      await yieldToMain()
      sliceStart = performance.now()
    }
  }
  let rx = 0
  for (let idx = 0; idx < rockList.length; idx++) {
    const p = rockList[idx]
    onProgress((names.length + idx) / totalItems, `Generating rock presets (${idx + 1}/${rockList.length})…`)
    rx += p.size + 2
    const rock = new THREE.Mesh(generateRock(p, 3), createRockMaterial())
    rock.position.set(rx, 0, 18)
    rock.castShadow = rock.receiveShadow = true
    group.add(rock)
    if (performance.now() - sliceStart >= 12) {
      await yieldToMain()
      sliceStart = performance.now()
    }
  }
  return { group, width: x }
}

/** The flat ground under the lineup. */
export function createLineupGround(): THREE.Mesh {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(360, 360).rotateX(-Math.PI / 2),
    createGroundMaterial(undefined, treeUniforms)
  )
  ground.receiveShadow = true
  return ground
}

/** The lineup's view. */
export function lineupView(width: number): { pos: V3; target: V3 } {
  return { pos: [width / 2, 30, 90], target: [width / 2, 10, 0] }
}

// Trees (all but SMALL_FLORA_RE) draw the cover field: `density` 1 keeps as many as the cover asks for, split between
// them in each biome's proportions; lower it to thin a species out. They take no `cluster`: the cover field's stands
// are the clumping.
export const SPECIES: VegetationSpecies[] = [
  // Mixed temperate broadleaf & conifer woodland
  {
    name: 'oak',
    density: 1,
    variants: 1,
    group: 'broadleaf'
  },
  {
    name: 'beech',
    density: 1,
    variants: 1,
    group: 'broadleaf'
  },
  {
    name: 'birch',
    density: 1,
    variants: 1,
    group: 'broadleaf'
  },
  {
    name: 'cottonwood',
    density: 1,
    variants: 1,
    group: 'broadleaf',
    maxSlope: 0.6
  },
  {
    name: 'spruce',
    density: 1,
    variants: 1,
    group: 'conifer'
  },
  // Utah / semi-arid pinyon-juniper & scrub-oak woodland
  {
    name: 'pinyon',
    density: 1,
    variants: 1,
    group: 'aridWoodland',
    maxSlope: 0.75
  },
  {
    name: 'juniper',
    density: 1,
    variants: 1,
    group: 'aridWoodland',
    maxSlope: 0.75
  },
  {
    name: 'scrubOak',
    density: 1,
    variants: 1,
    group: 'aridWoodland',
    maxSlope: 0.75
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

/** Where tall trees (and, closer in, everything) are kept away from: around the camera and along its first sightline. */
export interface SightClearance {
  camX: number
  camZ: number
  corridorEndX: number
  corridorEndZ: number
  tallRadius: number
  smallRadius: number
  corridorRadius: number
}

/** The overlook the default view searches around, and the direction it looks. */
const OVERLOOK = { x: 87, z: 21, dirX: -Math.SQRT1_2, dirZ: Math.SQRT1_2 }

export function createSightClearance(cam: { pos: V3; target: V3 } | null): SightClearance {
  const sc = {
    camX: OVERLOOK.x,
    camZ: OVERLOOK.z,
    corridorEndX: OVERLOOK.x - Math.SQRT1_2 * 34,
    corridorEndZ: OVERLOOK.z + Math.SQRT1_2 * 34,
    tallRadius: 15,
    smallRadius: 5,
    corridorRadius: 9.5
  }
  if (cam) {
    const dx = cam.target[0] - cam.pos[0]
    const dz = cam.target[2] - cam.pos[2]
    const len = Math.hypot(dx, dz) || 1
    sc.camX = cam.pos[0]
    sc.camZ = cam.pos[2]
    sc.corridorEndX = cam.pos[0] + (dx / len) * 11
    sc.corridorEndZ = cam.pos[2] + (dz / len) * 11
    sc.tallRadius = 6.5
    sc.smallRadius = 4.2
    sc.corridorRadius = 2.6
  }
  return sc
}

/** Cover tiles are kept this far beyond the scatter's reach around the camera (they are 1 km wide). */
const COVER_MARGIN = 400

/**
 * The world's cover field around the camera: 16 m lattice tiles built on the page's worker pool, read bilinearly
 * (computed on this thread, to the same values, only where a tile has not arrived yet).
 */
export function createCoverReader(world: World) {
  const lattice = new CoverLattice({ world, pool: worldWorkers() })
  let lastX = NaN
  let lastZ = NaN
  let last = Promise.resolve()
  return {
    at: (x: number, z: number): number => lattice.sample(x, z),
    /** Keeps the tiles within `reach` (+ a margin) of (x, z) built; cheap every frame. Resolves once they are. */
    follow(x: number, z: number, reach: number): Promise<void> {
      if (Math.hypot(x - lastX, z - lastZ) < 64) return last
      lastX = x
      lastZ = z
      last = lattice.request(x, z, reach + COVER_MARGIN)
      return last
    },
    dispose: () => lattice.dispose()
  }
}
export type CoverReader = ReturnType<typeof createCoverReader>

/** Biome species the sandbox does not build, drawn as a similar one it does until common 126 places them. */
const STAND_IN: Record<string, string> = {
  maple: 'beech',
  fir: 'spruce',
  pine: 'spruce',
  redwood: 'spruce',
  olive: 'scrubOak',
  cypress: 'juniper'
}

/** Per biome: each sandbox tree's share of that biome's trees (its scatter-table probabilities, as ratios). */
function canopyMix(world: World): Map<string, number>[] {
  const trees = new Set(SPECIES.map((s) => s.name).filter((n) => !SMALL_FLORA_RE.test(n)))
  return world.options.biomes.map((b) => {
    const mix = new Map<string, number>()
    let total = 0
    for (const e of b.scatter) {
      const name = STAND_IN[e.species] ?? e.species
      if (!trees.has(name)) continue
      mix.set(name, (mix.get(name) ?? 0) + e.probability)
      total += e.probability
    }
    for (const [k, v] of mix) mix.set(k, v / total)
    return mix
  })
}

/**
 * Per-species density: trees follow the cover field (`cover`), split by the biome mix; shrubs, understory and rocks
 * by biome weights with moisture/aridity/elevation fallbacks; nothing on water, in the sight clearance or in the
 * world's land-use clearings (corridors, farmland).
 */
export function createVegDensity(
  world: World,
  sightClearance: SightClearance,
  hasCamOverride: boolean,
  cover: (x: number, z: number) => number
): (name: string, x: number, z: number) => number {
  const bestSpecies: Record<string, number> = {}
  for (const b of world.options.biomes) {
    for (const entry of b.scatter) {
      bestSpecies[entry.species] = Math.max(bestSpecies[entry.species] ?? 0, entry.probability)
    }
  }
  const mixes = canopyMix(world)
  // Corridor strips and farmland at their exact edges (the 16 m cover lattice blurs them).
  const landUse = world.landUse instanceof SettlementLandUse ? world.landUse : null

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

  return (name: string, x: number, z: number): number => {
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
    if (landUse?.clears(x, z, !isSmall)) return 0

    if (!isWaterSafe(x, z, isSmall ? 1.0 : 2.2, isSmall ? 0.65 : 1.0, isSmall ? 0.5 : 0.7)) return 0

    // `isWaterSafe` already filled `vegSample` for `(x, z)`
    if (!isSmall) {
      // This tree's share of the trees of the biomes here that have any (the page draws no palms, acacias, …).
      let share = 0
      let wooded = 0
      for (let k = 0; k < vegSample.count; k++) {
        const mix = mixes[vegSample.biomes[k]]
        if (!mix?.size) continue
        wooded += vegSample.weights[k]
        share += vegSample.weights[k] * (mix.get(name) ?? 0)
      }
      return share > 0 ? (cover(x, z) * share) / wooded : 0
    }
    let biomeW = 0
    for (let k = 0; k < vegSample.count; k++) {
      const entry = world.options.biomes[vegSample.biomes[k]]?.scatter.find((item) => item.species === name)
      if (entry) biomeW += vegSample.weights[k] * entry.probability
    }
    const baseBiome = biomeW > 0 ? Math.min(1, biomeW / (bestSpecies[name] || 1)) : 0
    const moist = THREE.MathUtils.clamp((vegSample.moisture - 0.15) / 0.65, 0, 1)
    const arid = 1 - moist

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
}

/**
 * Every createVegetationLayers option the panel edits; a change regenerates (and re-bakes) all layers. `?crossfade=0`
 * switches full and far meshes without the dithered crossfade (to compare the pop).
 */
export function vegetationOptions(impostors: boolean) {
  return {
    seed: 3,
    variants: 1,
    farTriangles: 3000,
    crossfade: Number(new URLSearchParams(globalThis.location?.search).get('crossfade') ?? 8),
    castShadow: true,
    impostors,
    // 512 / 4 = 128 px per view: same 16-view bake as before, 4× the texels per view.
    impostor: { mode: 'octahedral', frames: 4, size: 512, hemisphere: true, alphaTest: 0.5 },
    density: Object.fromEntries(SPECIES.map((s) => [s.name, s.density])) as Record<string, number>
  }
}
export type VegetationSettings = ReturnType<typeof vegetationOptions>
type VegetationImpostor = NonNullable<Parameters<typeof createVegetationLayers>[0]['impostor']>

/** Panel ranges and choices of {@link vegetationOptions}. */
export const VEGETATION_PANEL = {
  ranges: {
    seed: [1, 100, 1],
    variants: [1, 6, 1],
    farTriangles: [500, 6000, 100],
    crossfade: [0, 20, 0.5],
    frames: [2, 16, 1],
    size: [128, 2048, 128],
    alphaTest: [0, 1, 0.01],
    ...Object.fromEntries(SPECIES.map((s) => [s.name, [0, 1, 0.01]]))
  } as Record<string, [number, number, number]>,
  choices: { mode: ['octahedral', 'billboard'] }
}

/** The scatter layers of every species, impostors baked with `renderer` (null: no impostors). */
export async function buildVegetationLayers(
  veg: VegetationSettings,
  renderer: THREE.WebGPURenderer | null,
  density: (name: string, x: number, z: number) => number,
  onProgress?: (done: number, total: number, detail: string) => void
) {
  const t = performance.now()
  const layers = await createVegetationLayers({
    species: SPECIES.map((s) => ({ ...s, variants: s.variants ?? veg.variants, density: veg.density[s.name] })),
    variants: veg.variants,
    seed: veg.seed,
    farTriangles: veg.farTriangles,
    crossfade: veg.crossfade,
    castShadow: veg.castShadow,
    renderer: veg.impostors ? renderer : null,
    lodDistances: [40, 120, 340],
    impostor: veg.impostor as VegetationImpostor,
    density,
    onProgress
  })
  console.log(`vegetation layers: ${(performance.now() - t).toFixed(0)} ms`)
  return layers
}

/** Scatter settings the sandbox starts from (the rest are the package defaults). */
export const SCATTER_START = { seed: 3, maxDistance: 300, buildBudget: 2 }
export const SCATTER_RANGES: Record<string, [number, number, number]> = {
  seed: [1, 100, 1],
  tileSize: [16, 256, 8],
  maxDistance: [100, 2000, 10],
  buildBudget: [0.5, 20, 0.5],
  lodHysteresis: [0, 0.5, 0.01],
  refreshDistance: [0.1, 20, 0.1],
  voxel: [0, 1, 0.01],
  voxelSize: [0.25, 8, 0.25]
}

/** Searches around an elevated ridge anchor until no tall tree disk clips the camera or immediate forward sightline. */
function findClearOverlook(
  scattered: Scatter,
  height: HeightFn,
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

/**
 * The default view: the highest clear spot near the overlook, looking down the valley. Moves the sight clearance
 * there too; call `scatter.regenerate()` afterwards so the density sees it.
 */
export function overlookView(scatter: Scatter, height: HeightFn, sc: SightClearance): { pos: V3; target: V3 } {
  const { dirX, dirZ } = OVERLOOK
  const { x: camX, z: camZ } = findClearOverlook(scatter, height, OVERLOOK.x, OVERLOOK.z, dirX, dirZ)
  const targetX = camX + dirX * 115
  const targetZ = camZ + dirZ * 115
  sc.camX = camX
  sc.camZ = camZ
  sc.corridorEndX = camX + dirX * 34
  sc.corridorEndZ = camZ + dirZ * 34
  return {
    pos: [camX, height(camX, camZ) + 14, camZ],
    target: [targetX, height(targetX, targetZ) + 3.5, targetZ]
  }
}

function buildBiomeGrassTints(world: World, basePreset: PresetName): Float32Array {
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

/**
 * View-safe ambient ground grass on bare slopes strictly above sea/water levels so boulders/rocks stay nestled in
 * organic tufts without blocking the overlook vista: the Grass options (less camera, scene and renderer).
 */
export function grassOptions(world: World, sun: THREE.DirectionalLight | null) {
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
  const terrain = (x: number, z: number): number => {
    const s = sampleGrassCached(x, z)
    const localSea = world.options.seaLevel - globeDrop(x, z)
    if (s.elevation < localSea + 0.65) return NaN
    if (!Number.isNaN(s.waterLevel) && s.elevation <= s.waterLevel + 0.55) return NaN
    if (s.river > 0.2) return NaN
    if (s.temperature < world.options.ground.snowTemperature) return NaN
    return s.elevation
  }
  const density = (x: number, z: number): number => {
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
  const sampleColor = (x: number, z: number): [number, number, number] => {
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
  return {
    frame: world.frame,
    origin: world.frame.origin,
    terrain,
    sun,
    preset: 'utahSteppe',
    detail: 'ambient',
    tileSize: 25,
    maxDistance: 95,
    maxBladeHeight: 0.3,
    cameraClearance: 2.6,
    minAltitude: world.options.seaLevel + 0.65,
    maxSlope: 0.85,
    density,
    sampleColor,
    buildBudget: 2
  } satisfies GrassInput & { terrain: HeightFn }
}

/** threejs-trees' global environment, as the panel edits it. */
export const ENVIRONMENT = {
  windStrength: 0.35,
  windSpeed: 1,
  wetness: 0,
  snow: 0,
  burn: 0,
  damage: 0,
  voxel: 0,
  voxelSize: 1
}
const unit: [number, number, number] = [0, 1, 0.01]
export const ENVIRONMENT_RANGES: Record<string, [number, number, number]> = {
  windStrength: [0, 1.5, 0.01],
  windSpeed: [0, 3, 0.01],
  wetness: unit,
  snow: unit,
  burn: unit,
  damage: unit,
  voxel: unit,
  voxelSize: [0.25, 8, 0.25]
}

/** The sandbox's sun. */
export const SUN = { elevation: 28, azimuth: 50 }

/** The HUD line: scatter stats, or (for the lineup) the preset counts. */
export function describe(fps: number, s: ScatterStats | null | undefined): string {
  return s
    ? `${fps.toFixed(0)} fps · tiles ${s.tiles} · instances ${s.instances} · drawn ${s.visible} · meshes ${s.meshes}`
    : `${fps.toFixed(0)} fps · ${Object.keys(species).length} species, ${Object.keys(rocks).length} rocks`
}
