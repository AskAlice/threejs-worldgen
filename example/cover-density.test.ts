import { test } from 'node:test'
import assert from 'node:assert/strict'
import { World, createSample, understoryDensity } from 'threejs-biomes'
import {
  createCanopyDensity,
  createCoverReader,
  createUnderstoryDensity,
  saplingOf,
  understorySpecies
} from './shared/cover-density.ts'

/** The demo world's trees (no beech), and the scatter sandbox's (with beech). */
const DEMO_TREES = ['oak', 'birch', 'cottonwood', 'spruce', 'pinyon', 'juniper', 'scrubOak']
const SANDBOX_TREES = [...DEMO_TREES, 'beech']

/** A sample standing in `biomes` (indices into the world's biomes) with `weights`. */
function at(biomes: number[], weights: number[]) {
  const s = createSample(8)
  s.count = biomes.length
  biomes.forEach((b, k) => {
    s.biomes[k] = b
    s.weights[k] = weights[k]
  })
  return s
}

test('tree densities add up to the cover wherever a biome here grows the page trees, and are 0 elsewhere', () => {
  const world = new World({ seed: 1 })
  const canopy = createCanopyDensity(world, DEMO_TREES, (x, z) => world.coverAt(x, z).cover)
  const s = createSample(8)
  let wooded = 0
  let bare = 0
  for (let z = -20_000; z < 20_000; z += 1_337)
    for (let x = -20_000; x < 20_000; x += 1_337) {
      world.sample(x, z, s)
      const sum = DEMO_TREES.reduce((a, n) => a + canopy.density(n, x, z, s), 0)
      let grows = false
      for (let k = 0; k < s.count; k++)
        grows ||= world.options.biomes[s.biomes[k]].scatter.some((e) => canopy.trees.has(e.species))
      if (grows) {
        assert.ok(Math.abs(sum - world.coverAt(x, z).cover) < 1e-6, `cover at ${x}, ${z}`)
        if (sum > 0) wooded++
      } else {
        assert.equal(sum, 0)
        bare++
      }
    }
  assert.ok(wooded > 50 && bare > 0, `${wooded} wooded, ${bare} bare`)
})

test("a biome's trees share its cover in its scatter-table proportions, missing species drawn as stand-ins", () => {
  const world = new World({ seed: 1 })
  const biomes = world.options.biomes
  const deciduous = biomes.findIndex((b) => b.scatter.some((e) => e.species === 'beech'))
  const savanna = biomes.findIndex((b) => b.scatter.some((e) => e.species === 'acacia'))
  const p = (sp: string) => biomes[deciduous].scatter.find((e) => e.species === sp)?.probability ?? 0
  const total = p('oak') + p('beech') + p('maple') + p('cottonwood') + p('scrubOak')
  const half = () => 0.5

  // The sandbox builds beech, so maple is drawn as beech; the demo world has none, so both are drawn as oak.
  const sandbox = createCanopyDensity(world, SANDBOX_TREES, half)
  const demo = createCanopyDensity(world, DEMO_TREES, half)
  const s = at([deciduous], [1])
  assert.ok(Math.abs(sandbox.density('oak', 0, 0, s) - (0.5 * p('oak')) / total) < 1e-6)
  assert.ok(Math.abs(sandbox.density('beech', 0, 0, s) - (0.5 * (p('beech') + p('maple'))) / total) < 1e-6)
  assert.ok(Math.abs(demo.density('oak', 0, 0, s) - (0.5 * (p('oak') + p('beech') + p('maple'))) / total) < 1e-6)
  assert.ok(Math.abs(demo.density('cottonwood', 0, 0, s) - (0.5 * p('cottonwood')) / total) < 1e-6)
  assert.equal(demo.density('spruce', 0, 0, s), 0)
  assert.equal(demo.density('beech', 0, 0, s), 0)

  // Half in a savanna, whose acacias and baobabs the page does not build: the forest half's trees take all the cover.
  const edge = at([deciduous, savanna], [0.5, 0.5])
  assert.ok(Math.abs(demo.density('oak', 0, 0, edge) - demo.density('oak', 0, 0, s)) < 1e-6)
  assert.equal(demo.density('oak', 0, 0, at([savanna], [1])), 0)
  assert.ok(!demo.trees.has('acacia') && demo.trees.has('oak'))
})

test('the cover reader reads the cover lattice, built in place without a worker pool', async () => {
  const world = new World({ seed: 2 })
  const cover = createCoverReader(world)
  await cover.follow(300, -200, 300)
  // Lattice points (16 m apart) hold coverAt exactly; `at` is NaN where no tile is built.
  for (const [x, z] of [
    [304, -208],
    [-112, 48],
    [704, 304]
  ])
    assert.ok(Math.abs(cover.at(x, z) - world.coverAt(x, z).cover) < 1e-6, `${x}, ${z}`)
  cover.dispose()
})

test('understory grows at biome weight x entry probability x canopy light; saplings are young canopy trees', () => {
  const world = new World({ seed: 1 })
  const biomes = world.options.biomes
  const id = (name: string) => biomes.findIndex((b) => b.id === name)
  const [deciduous, taiga, dry, grassland] = ['deciduousForest', 'taiga', 'dryForest', 'grassland'].map(id)
  const entry = (b: number, sp: string) => biomes[b].understory!.find((e) => e.species === sp)!
  const saplings = ['oak', 'beech', 'spruce', 'birch']
  let c = 1
  const u = createUnderstoryDensity(world, saplings, () => c)
  const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`)
  const s = at([deciduous], [1])

  // Closed canopy: the full shade layer, a few shrubs and fewer saplings; open land: none of them.
  close(u.density('forestHerb', 0, 0, s), entry(deciduous, 'forestHerb').probability, 'herb, closed')
  close(u.density('hazel', 0, 0, s), entry(deciduous, 'hazel').probability * understoryDensity(1, 'shrub'), 'hazel')
  c = 0.45
  assert.ok(u.density('hazel', 0, 0, s) > 3 * entry(deciduous, 'hazel').probability * understoryDensity(1, 'shrub'))
  c = 0
  for (const sp of u.species) assert.equal(u.density(sp, 0, 0, s), 0, `${sp} on open land`)
  c = 1

  // Saplings: the biome's sapling density split between the page's canopy trees like its canopy (maple as beech).
  const sapling = entry(deciduous, 'sapling').probability * understoryDensity(1, 'edge')
  const total = saplings.reduce((a, t) => a + u.density(saplingOf(t), 0, 0, s), 0)
  close(total, sapling, 'saplings sum')
  const p = (sp: string) => biomes[deciduous].scatter.find((e) => e.species === sp)!.probability
  close(u.density(saplingOf('oak'), 0, 0, s), (sapling * p('oak')) / (p('oak') + p('beech') + p('maple')), 'oak')
  assert.equal(u.density(saplingOf('spruce'), 0, 0, s), 0)
  assert.ok(u.density(saplingOf('spruce'), 0, 0, at([taiga], [1])) > 0)

  // Taiga floor is bilberry; grassland grows no understory; a forest at half weight grows half of it.
  close(u.density('bilberry', 0, 0, at([taiga], [1])), entry(taiga, 'bilberry').probability, 'bilberry')
  assert.equal(u.density('bilberry', 0, 0, s), 0)
  for (const sp of u.species) assert.equal(u.density(sp, 0, 0, at([grassland], [1])), 0, `${sp} in grassland`)
  close(
    u.density('forestHerb', 0, 0, at([deciduous, grassland], [0.5, 0.5])),
    u.density('forestHerb', 0, 0, s) / 2,
    'half'
  )

  // A species is placed at its closest table spacing, so a biome that spaces it wider gets fewer per point.
  const deadfall = understorySpecies(biomes).get('deadfall')!
  assert.equal(
    deadfall.spacing,
    Math.min(
      ...biomes
        .flatMap((b) => b.understory ?? [])
        .filter((e) => e.species === 'deadfall')
        .map((e) => e.spacing)
    )
  )
  close(
    u.density('deadfall', 0, 0, at([dry], [1])),
    entry(dry, 'deadfall').probability * (deadfall.spacing / entry(dry, 'deadfall').spacing) ** 2,
    'dry-forest deadfall'
  )
  assert.ok(u.species.has('treeFern') && u.species.has(saplingOf('birch')) && !u.species.has('sapling'))
})
