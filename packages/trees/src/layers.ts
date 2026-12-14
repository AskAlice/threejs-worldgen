import {
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  type Material,
  type Renderer
} from 'three/webgpu'
import {
  createLazyImpostor,
  hash,
  hashString,
  type ImpostorCache,
  type ImpostorOptions,
  impostorBounds,
  impostorCacheKey,
  indexedDBImpostorCache,
  type PlacementRules,
  type RuleSpec,
  type ScatterLayer
} from 'threejs-scatter'
import { float } from 'three/tsl'
import {
  applyImpostorWeather,
  createBarkMaterial,
  createFruitMaterial,
  createLeafMaterial,
  createRockMaterial,
  impostorFoliageMask,
  type WeatherInputs
} from './materials.ts'
import { generateRock, rocks, type RockParams } from './rock.ts'
import { DEFAULT_TREE_PARAMS, species as speciesPresets, type TreeParams } from './species.ts'
import { generateTreeLevels, type TreeGeometry, youngTree } from './tree.ts'

/**
 * One kind of plant (or rock) in a vegetation set. Any placement rule left out gets a sensible default for the kind
 * (rocks tilt onto the slope and sink in, trees stand upright and avoid cliffs).
 */
export interface VegetationSpecies extends Partial<Omit<PlacementRules, 'name' | 'density'>> {
  /** A `species` preset (`'oak'`, `'spruce'`, …), a `rocks` preset (`'boulder'`, …), or any name when `params` is given. */
  name: string
  /** Overrides on top of the preset: tree params, or rock params for rock presets. */
  params?: Partial<TreeParams> | Partial<RockParams>
  /** Share (0..1) of the blue-noise points this species takes. */
  density: number
  /** Distinct generated variants (overrides `VegetationOptions.variants`). */
  variants?: number
}

/** Options of {@link createVegetationLayers}. Plain data except `density` and `renderer`. */
export interface VegetationOptions {
  /** What grows. */
  species: VegetationSpecies[]
  /** Generated variants per species (each a different seed; instances pick one at random). */
  variants?: number
  /** Seed for the variants' shapes. */
  seed?: number
  /**
   * Per-position density multiplier for each species, e.g. biome weights:
   * `(name, x, z) => biomes.weights(x, z).forest`. Multiplies the species' own `density`. Or a threejs-scatter
   * `RuleSpec`, so tiles can build in workers: each layer gets it with `species` (the name) and `share` (the species'
   * `density` split between its variants) added to its params, and the rule multiplies the two the same way.
   */
  density?: ((species: string, x: number, z: number) => number) | RuleSpec | null
  /** @deprecated Impostors bake when first drawn now (see {@link VegetationOptions.impostors}); a renderer only turns them on. */
  renderer?: Renderer | null
  /**
   * Far level: octahedral impostors, each baked the first time it is drawn (one bake a frame) and kept in
   * `impostorCache` for the next visit; it dithers in once baked. Default: true when `renderer` is given. Without them
   * the far mesh draws out to the last `lodDistances` (or attach them later with {@link bakeVegetationImpostors}).
   */
  impostors?: boolean
  /** Where baked impostors are kept between visits. Default: IndexedDB where there is one; null bakes every visit. */
  impostorCache?: ImpostorCache | null
  /**
   * End distances of the full mesh (T0), far mesh (T1) and impostor (T2) for a 15 m tree. Each species scales them by
   * its size (×0.12…×1, see {@link vegetationTierDistances}), so ferns switch level sooner than tall trees and no tree
   * draws a level past the distance given. Without impostors the far mesh ends at the last distance, scaled ×0.12…×3.
   */
  lodDistances?: [full: number, far: number, impostor: number]
  /** Triangle budget of a tree's far mesh (T1); see `TreeDetailOptions.maxTriangles`. Rocks drop two detail steps. */
  farTriangles?: number
  /**
   * Width (metres, for a 15 m tree; scaled like the mesh distances) of the dithered crossfade from the full mesh to
   * the far mesh, ending at the full mesh's distance. 0 switches at that distance.
   */
  crossfade?: number
  /**
   * Width (metres, for a 15 m tree; scaled like the mesh distances) of the dithered crossfade from the far mesh to the
   * impostor, ending at the far mesh's distance. Default 20; 0 switches.
   */
  impostorCrossfade?: number
  /** @deprecated Ignored: a tree's far mesh is sized by {@link VegetationOptions.farTriangles}. */
  simplifiedDetail?: number
  /** Impostor bake settings. */
  impostor?: Partial<ImpostorOptions>
  /** Whether mesh levels cast shadows (impostors never do). */
  castShadow?: boolean
  /** Weather inputs for every generated material (see `WeatherInputs`); defaults follow the global `treeUniforms`. */
  weather?: WeatherInputs
  /** Optional progress callback invoked between species/variant builds and material texture generation. */
  onProgress?: (done: number, total: number, detail: string) => void
}

const DEFAULT_LOD_DISTANCES: [number, number, number] = [40, 120, 420]

/**
 * The LOD constant `k` of a species `size` metres tall (a tree's height, a rock's size): its levels end at
 * `lodDistances` × `k` (×0.12…×3, 15 m = ×1), the mesh levels at most ×1. Distances only, so every system can pick a
 * species' level from its camera distance alone.
 */
export function vegetationLodScale(size: number): number {
  return Math.min(3, Math.max(0.12, size / 15))
}

/**
 * End distances of the levels of a species `size` metres tall: `[full mesh, far mesh, impostor]` with impostors (each
 * `lodDistances` × min(1, k)), `[full mesh, far mesh, 0]` without (the far mesh to the last distance × k).
 */
export function vegetationTierDistances(
  size: number,
  lodDistances: readonly [number, number, number] = DEFAULT_LOD_DISTANCES,
  impostors = true
): [number, number, number] {
  const k = vegetationLodScale(size)
  const kMesh = Math.min(1, k)
  const [full, far, last] = lodDistances
  return impostors ? [full * kMesh, far * kMesh, last * kMesh] : [full * kMesh, last * k, 0]
}

/** Bump when what the bake materials draw changes in a way their factories' source (hashed into the key) misses. */
const TREES_BAKE_VERSION = 2 // 2: baked from the far mesh with 64px leaf textures
const BAKE_CODE = String([createBarkMaterial, createLeafMaterial, createFruitMaterial, createRockMaterial])
let defaultCache: ImpostorCache | null | undefined

/** A cheap fingerprint of a geometry (a few thousand samples of its attributes), for impostor cache keys. */
function geometryKey(g: BufferGeometry): number {
  let h = 0x811c9dc5
  for (const name of ['position', 'normal', 'uv', 'color', 'cardRandom']) {
    const a = g.getAttribute(name)?.array
    if (!a) continue
    const step = Math.max(1, Math.floor(a.length / 4096))
    for (let i = 0; i < a.length; i += step) h = Math.imul(h ^ Math.round(a[i] * 4096), 0x01000193)
    h = Math.imul(h ^ a.length, 0x01000193)
  }
  return h >>> 0
}

/**
 * Builds scatter layers for a set of species: a few generated variants each, with a full mesh, a simplified mesh and
 * (with a renderer) a baked impostor, plus placement rules. Variants of a species share one blue-noise point set, so
 * they never overlap; give several species the same `group` to make them share one too (a mixed canopy).
 *
 * Pass the result as `layers` to a `Scatter`; free it with `disposeLayers` from threejs-scatter.
 *
 * @example
 * ```ts
 * const layers = await createVegetationLayers({
 *   species: [{ name: 'oak', density: 0.5, group: 'canopy' }, { name: 'beech', density: 0.4, group: 'canopy' }, { name: 'fern', density: 0.6 }],
 *   renderer,
 * })
 * Scatter.create({ camera, scene, terrain, layers })
 * ```
 */
export async function createVegetationLayers(options: VegetationOptions): Promise<ScatterLayer[]> {
  const seed = options.seed ?? 1
  const lodDistances = options.lodDistances ?? DEFAULT_LOD_DISTANCES
  const impostors = options.impostors ?? !!options.renderer
  const cache =
    options.impostorCache !== undefined ? options.impostorCache : (defaultCache ??= indexedDBImpostorCache())
  const impostorOptions = { size: 1024, ...options.impostor }
  const layers: ScatterLayer[] = []
  let totalVariants = 0
  for (const sp of options.species) {
    totalVariants += Math.max(1, Math.round(sp.variants ?? options.variants ?? 3))
  }
  const total = Math.max(1, totalVariants)
  let completed = 0
  let sliceStart = performance.now()
  const yieldIfNeeded = async (detail: string, count = completed): Promise<void> => {
    options.onProgress?.(Math.min(count, total), total, detail)
    if (performance.now() - sliceStart >= 12 && typeof setTimeout === 'function') {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      sliceStart = performance.now()
    }
  }

  for (const sp of options.species) {
    const isRock = sp.name in rocks && !(sp.name in speciesPresets)
    const preset = isRock ? undefined : (speciesPresets as Record<string, TreeParams | undefined>)[sp.name]
    if (!isRock && !preset && !sp.params)
      throw new Error(`createVegetationLayers: unknown species "${sp.name}" (give \`params\` for a custom one)`)
    const variants = Math.max(1, Math.round(sp.variants ?? options.variants ?? 3))
    // At its `age`: a sapling's levels of detail, shadows and spacing are a sapling's, not the mature tree's.
    const tree: TreeParams = youngTree({ ...DEFAULT_TREE_PARAMS, ...preset, ...(sp.params as Partial<TreeParams>) })
    const rock: RockParams = { ...rocks[sp.name as keyof typeof rocks], ...(sp.params as Partial<RockParams>) }
    const size = isRock ? rock.size : tree.height
    const kMesh = Math.min(1, vegetationLodScale(size))
    const [nearD, farMeshD] = vegetationTierDistances(size, lodDistances, false)
    const [, midD, impostorD] = vegetationTierDistances(size, lodDistances, true)
    const mo = { weather: options.weather }
    await yieldIfNeeded(`Generating ${sp.name} materials…`)
    const materialsFor = (
      o: typeof mo & { calm?: boolean; cutout?: boolean; bake?: boolean }
    ): Material | Material[] =>
      isRock
        ? createRockMaterial(o)
        : [createBarkMaterial(tree, o), createLeafMaterial(tree, o), createFruitMaterial(tree, o)]
    const material = materialsFor(mo)
    // Baked from clear-weather, unvaried copies; the live weather and each instance's colour shift and thinning are
    // applied on top (applyImpostorWeather), as on the meshes, so nothing is baked in twice or frozen at bake time.
    // Bake targets have no MSAA, so the leaves cut out (common 137).
    const bakeSource = (geometry: BufferGeometry) => {
      const zero = float(0)
      const bakeMaterials = materialsFor({
        calm: true,
        cutout: true,
        bake: true,
        weather: { wetness: zero, snow: zero, burn: zero, damage: zero }
      })
      const mats = Array.isArray(bakeMaterials) ? bakeMaterials : [bakeMaterials]
      const foliage = new Set(mats.slice(1))
      return {
        object: new Group().add(new Mesh(geometry, mats.length > 1 ? mats : mats[0])),
        mask: (m: Material) => impostorFoliageMask(foliage.has(m)),
        dispose: () => {
          for (const m of mats) m.dispose() // only ever cloned by the bake (never rendered themselves)
        }
      }
    }
    // The cache slot is the variant (what it looks like); the key is the code that draws it.
    const slot = impostorCacheKey(sp.name, isRock ? rock : tree, seed, impostorOptions)
    const share = sp.density / variants
    const userDensity = options.density
    const density = !userDensity
      ? share
      : typeof userDensity === 'function'
        ? (x: number, z: number) => share * userDensity(sp.name, x, z)
        : { rule: userDensity.rule, params: { ...(userDensity.params as object), species: sp.name, share } }

    for (let v = 0; v < variants; v++) {
      await yieldIfNeeded(`Growing ${sp.name} (${v + 1}/${variants})…`)
      const vSeed = hash(seed, hashString(sp.name), v)
      let full: BufferGeometry
      let simple: BufferGeometry
      if (isRock) {
        full = generateRock(rock, vSeed)
        simple = generateRock({ ...rock, detail: Math.max(1, rock.detail - 2) }, vSeed)
      } else {
        const [a, b] = generateTreeLevels(tree, vSeed, [1, { maxTriangles: options.farTriangles ?? 3000 }])
        full = mergeTreeGeometry(a)
        simple = mergeTreeGeometry(b)
      }
      const layerCastShadow = (options.castShadow ?? true) && (isRock ? size >= 2.0 : size >= 3.5)
      layers.push({
        name: `${sp.name}#${v}`,
        group: sp.group ?? sp.name,
        spacing: sp.spacing ?? (isRock ? rock.spacing : tree.spacing),
        density,
        minSlope: sp.minSlope ?? 0,
        maxSlope: sp.maxSlope ?? (isRock ? Infinity : 1),
        minHeight: sp.minHeight ?? -Infinity,
        maxHeight: sp.maxHeight ?? Infinity,
        cluster: sp.cluster ?? null,
        scale: sp.scale ?? (isRock ? [0.5, 1.6] : tree.scaleRange),
        align: sp.align ?? (isRock ? 1 : 0),
        randomYaw: sp.randomYaw ?? true,
        tilt: sp.tilt ?? (isRock ? 0 : tree.leanVariation),
        sink: sp.sink ?? (isRock ? size * 0.1 : 0.05),
        colorVariation: sp.colorVariation ?? 0.12,
        lods: [
          {
            distance: nearD,
            geometry: full,
            material,
            castShadow: layerCastShadow,
            fade: isRock ? 0 : (options.crossfade ?? 8) * kMesh
          },
          // The far mesh casts too (trees 07): the full mesh ends at ~40 m, well inside a sun's shadow range.
          { distance: farMeshD, geometry: simple, material, castShadow: layerCastShadow }
        ],
        impostor: null,
        castShadow: layerCastShadow,
        receiveShadow: true
      })
      const layer = layers[layers.length - 1]
      // Baked from the far mesh it takes over from, so crown coverage and shading match at the hand-off; its
      // geometry is usually on the GPU already (the full mesh is not, beyond 40 m).
      const attach = () => {
        const impostor = createLazyImpostor({
          bounds: impostorBounds(new Mesh(simple)),
          impostor: impostorOptions,
          build: () => bakeSource(simple),
          cache: cache
            ? {
                store: cache,
                name: `trees/${sp.name}#${v}/${slot}`,
                key: impostorCacheKey(TREES_BAKE_VERSION, BAKE_CODE, geometryKey(simple))
              }
            : undefined
        })
        applyImpostorWeather(impostor.material, impostor.surface, { ...mo, rock: isRock, params: tree })
        // New lods array: a Scatter holds a shallow copy of the layer and must not see half a change.
        layer.lods = [
          layer.lods[0],
          {
            ...layer.lods[1],
            distance: midD,
            fade: isRock ? 0 : (options.impostorCrossfade ?? 20) * kMesh
          }
        ]
        layer.impostor = {
          distance: impostorD,
          geometry: impostor.geometry,
          material: impostor.material,
          castShadow: false
        }
      }
      if (impostors) attach()
      else pendingImpostors.set(layer, attach)
      completed++
      await yieldIfNeeded(`Growing ${sp.name} (${completed}/${total})…`, completed)
    }
  }
  return layers
}

const pendingImpostors = new WeakMap<ScatterLayer, () => void>()

/**
 * Gives layers made by {@link createVegetationLayers} without impostors their far impostor level (baked when first
 * drawn, see {@link VegetationOptions.impostors}). The layers change in place; pass them to the scatter again
 * (`scatter.set({ layers })`). Returns whether any layer changed; nothing changes once `cancelled` returns true.
 * @deprecated Pass `impostors: true` to createVegetationLayers instead.
 */
export async function bakeVegetationImpostors(
  layers: readonly ScatterLayer[],
  _renderer?: Renderer,
  cancelled: () => boolean = () => false
): Promise<boolean> {
  let changed = false
  for (const l of layers) {
    const attach = pendingImpostors.get(l)
    pendingImpostors.delete(l)
    if (attach && !cancelled()) {
      attach()
      changed = true
    }
  }
  return changed
}

/**
 * Merges a tree's parts into one geometry with groups by material index (0 = bark, 1 = leaves, 2 = fruit), ready for a
 * `[bark, leaves, fruit]` material array and a single instanced draw per level of detail. Disposes the parts.
 */
export function mergeTreeGeometry(tree: TreeGeometry): BufferGeometry {
  const parts = (
    [
      [tree.trunk, 0],
      [tree.leaves, 1],
      [tree.fruit, 2]
    ] as const
  ).filter((p): p is readonly [BufferGeometry, 0 | 1 | 2] => !!p[0])
  const out = new BufferGeometry()
  for (const name of ['position', 'normal', 'uv', 'color', 'cardRandom']) {
    const size = tree.trunk.getAttribute(name).itemSize
    const arrays = parts.map(([g]) => g.getAttribute(name).array as Float32Array)
    const merged = new Float32Array(arrays.reduce((n, a) => n + a.length, 0))
    let o = 0
    for (const a of arrays) {
      merged.set(a, o)
      o += a.length
    }
    out.setAttribute(name, new Float32BufferAttribute(merged, size))
  }
  const vertexCount = out.getAttribute('position').count
  const indices =
    vertexCount <= 65536
      ? new Uint16Array(parts.reduce((n, [g]) => n + g.index!.count, 0))
      : new Uint32Array(parts.reduce((n, [g]) => n + g.index!.count, 0))
  let start = 0
  let offset = 0
  for (const [g, materialIndex] of parts) {
    const index = g.index!.array
    if (index.length) out.addGroup(start, index.length, materialIndex) // empty parts (a twig-less simplified shrub) are skipped
    for (let k = 0; k < index.length; k++) indices[start + k] = index[k] + offset
    start += index.length
    offset += g.getAttribute('position').count
  }
  out.setIndex(new BufferAttribute(indices, 1))
  out.boundingBox = tree.bounds.clone()
  out.computeBoundingSphere()
  for (const [g] of parts) g.dispose()
  return out
}
