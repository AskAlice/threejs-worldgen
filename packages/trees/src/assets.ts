import { Group, Mesh } from 'three/webgpu'
import type { AssetDef, AssetParam, PlacementRule } from 'threejs-biomes'
import { createBarkMaterial, createFruitMaterial, createLeafMaterial } from './materials.ts'
import { species, type SpeciesName, type TreeParams } from './species.ts'
import { generateTree } from './tree.ts'

const num = (value: number, min: number, max: number, step = 0.01): AssetParam => ({
  type: 'number',
  default: value,
  min,
  max,
  step
})

/** A floor or understory generator in the asset gallery: its editable params, each driving one `TreeParams` field. */
interface FloraEntry {
  species: SpeciesName
  name: string
  category: string
  tags: string[]
  aliases?: string[]
  placement: PlacementRule
  params: Record<string, [field: keyof TreeParams, param: AssetParam]>
}

const FOREST: PlacementRule = { surface: 'ground', slope: [0, 0.7], temperature: [-6, 30] }
const TROPICAL: PlacementRule = { surface: 'ground', slope: [0, 0.7], temperature: [16, 40] }

const FLORA: FloraEntry[] = [
  {
    species: 'deadfall',
    name: 'Deadfall log',
    category: 'deadwood',
    tags: ['forest floor', 'fallen', 'log', 'trunk', 'deadwood', 'moss', 'fungi'],
    aliases: ['fallen tree', 'windthrow', 'coarse woody debris'],
    placement: FOREST,
    params: {
      decay: ['age', num(0.55, 0, 1)],
      length: ['trunkHeight', num(7, 2, 16, 0.1)],
      radius: ['baseRadius', num(0.3, 0.08, 0.8)],
      pieces: ['stems', num(1, 1, 4, 1)]
    }
  },
  {
    species: 'stump',
    name: 'Stump',
    category: 'deadwood',
    tags: ['forest floor', 'stump', 'cut', 'snapped', 'deadwood', 'moss', 'fungi'],
    aliases: ['tree stump'],
    placement: FOREST,
    params: {
      decay: ['age', num(0.4, 0, 1)],
      height: ['height', num(0.6, 0.2, 2, 0.05)],
      radius: ['baseRadius', num(0.3, 0.08, 0.9)],
      snapped: ['jitter', num(0.5, 0, 1)]
    }
  },
  {
    species: 'fungi',
    name: 'Toadstools',
    category: 'fungus',
    tags: ['forest floor', 'fungi', 'mushroom', 'toadstool'],
    aliases: ['mushrooms'],
    placement: FOREST,
    params: { count: ['stems', num(6, 1, 16, 1)], capSize: ['fruitSize', num(0.08, 0.02, 0.25)] }
  },
  {
    species: 'forestHerb',
    name: 'Forest herb',
    category: 'plant',
    tags: ['forest floor', 'herb', 'ground cover', 'wild garlic'],
    aliases: ['ramsons', 'wood sorrel'],
    placement: FOREST,
    params: { leaves: ['leafDensity', num(9, 3, 20, 1)], leafSize: ['leafSize', num(0.22, 0.08, 0.5)] }
  },
  {
    species: 'hazel',
    name: 'Hazel',
    category: 'shrub',
    tags: ['understory', 'shrub', 'coppice', 'deciduous'],
    aliases: ['corylus'],
    placement: FOREST,
    params: { height: ['height', num(4.5, 2, 7, 0.1)], stems: ['stems', num(7, 2, 14, 1)] }
  },
  {
    species: 'rhododendron',
    name: 'Rhododendron',
    category: 'shrub',
    tags: ['understory', 'shrub', 'evergreen', 'flowering', 'alpine rose'],
    aliases: ['azalea', 'alpenrose'],
    placement: { surface: 'ground', slope: [0, 0.8], temperature: [-8, 26] },
    params: { height: ['height', num(2.6, 0.6, 5, 0.1)], flowers: ['fruit', num(0.3, 0, 1)] }
  },
  {
    species: 'bilberry',
    name: 'Bilberry',
    category: 'shrub',
    tags: ['understory', 'dwarf shrub', 'berries', 'taiga', 'heath'],
    aliases: ['blueberry', 'whortleberry', 'vaccinium'],
    placement: { surface: 'ground', slope: [0, 0.8], temperature: [-12, 22] },
    params: { height: ['height', num(0.35, 0.15, 0.7)], berries: ['fruit', num(0.5, 0, 1)] }
  },
  {
    species: 'treeFern',
    name: 'Tree fern',
    category: 'plant',
    tags: ['understory', 'fern', 'rainforest', 'tropical'],
    aliases: ['dicksonia', 'cyathea'],
    placement: { surface: 'ground', slope: [0, 0.8], temperature: [8, 40] },
    params: { height: ['height', num(4.2, 1.5, 8, 0.1)], fronds: ['leafDensity', num(14, 6, 24, 1)] }
  },
  {
    species: 'tropicalHerb',
    name: 'Big-leaf herb',
    category: 'plant',
    tags: ['understory', 'herb', 'tropical', 'rainforest', 'big leaf'],
    aliases: ['elephant ear', 'alocasia', 'tropical herb'],
    placement: TROPICAL,
    params: { leaves: ['leafDensity', num(7, 3, 14, 1)], leafSize: ['leafSize', num(0.9, 0.3, 1.8)] }
  },
  {
    species: 'understoryPalm',
    name: 'Understory palm',
    category: 'plant',
    tags: ['understory', 'palm', 'tropical', 'rainforest'],
    aliases: ['parlour palm', 'chamaedorea'],
    placement: TROPICAL,
    params: { height: ['height', num(2.2, 0.8, 4, 0.1)], fronds: ['leafDensity', num(9, 4, 16, 1)] }
  }
]

/** Space-colonisation tree species a sapling can be grown from. */
const SAPLING_SPECIES = (Object.keys(species) as SpeciesName[]).filter(
  (k) => species[k].kind === 'colonization' && species[k].height >= 6
)

/** One generated plant as an object: a mesh per part (bark, leaves, fruit), casting and receiving shadows. */
export function createPlant(params: TreeParams, seed: number): Group {
  const tree = generateTree(params, seed)
  const group = new Group()
  const makers = [createBarkMaterial, createLeafMaterial, createFruitMaterial]
  ;[tree.trunk, tree.leaves, tree.fruit].forEach((geometry, i) => {
    if (!geometry) return
    const mesh = new Mesh(geometry, makers[i](params))
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
  })
  return group
}

const numbers = (values: Record<string, unknown>, keys: FloraEntry['params']): Partial<TreeParams> => {
  const out: Record<string, number> = {}
  for (const [key, [field, param]] of Object.entries(keys)) {
    const v = Number(values[key] ?? (param.type === 'number' ? param.default : Number.NaN))
    if (Number.isFinite(v)) out[field] = v
  }
  return out as Partial<TreeParams>
}

/**
 * The forest-floor and understory generators (deadfall, stumps, toadstools, herbs, understory shrubs, tree ferns,
 * understory palms) and saplings as asset definitions for threejs-worldgen's `AssetRegistry`
 * (`registry.register(...floraAssets())`): fuzzy-searchable, with a few JSON parameters each and a seeded generator.
 */
export function floraAssets(): AssetDef[] {
  const defs: AssetDef[] = FLORA.map((e) => ({
    id: `trees/${e.species}`,
    name: e.name,
    package: 'threejs-trees',
    category: e.category,
    tags: e.tags,
    aliases: e.aliases,
    params: Object.fromEntries(Object.entries(e.params).map(([k, [, param]]) => [k, param])),
    placement: e.placement,
    create: (params, seed) => createPlant({ ...species[e.species], ...numbers(params, e.params) }, seed)
  }))
  defs.push({
    id: 'trees/sapling',
    name: 'Sapling',
    package: 'threejs-trees',
    category: 'tree',
    tags: ['young tree', 'regrowth', 'clearing', 'edge', 'understory'],
    aliases: ['seedling', 'young tree'],
    params: {
      species: { type: 'choice', default: 'beech', options: SAPLING_SPECIES },
      age: num(0.15, 0.02, 0.6)
    },
    placement: FOREST,
    create: (params, seed) => {
      const name = SAPLING_SPECIES.includes(params.species as SpeciesName) ? (params.species as SpeciesName) : 'beech'
      return createPlant({ ...species[name], age: Number(params.age ?? 0.15) }, seed)
    }
  })
  return defs
}
