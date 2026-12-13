import { test } from 'node:test'
import assert from 'node:assert/strict'
import { World, createSample } from 'threejs-biomes'
import { createCanopyDensity, createCoverReader } from './shared/cover-density.ts'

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
