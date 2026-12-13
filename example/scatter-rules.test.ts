import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CoverLattice } from 'threejs-biomes'
import { DEFAULT_PLACEMENT, buildScatterTile, type ScatterTileJob } from 'threejs-scatter'
import { createGlobeWorld } from './shared/globe-world.ts'
import { VEG_COVER, VEG_RULES, VEG_WORLD } from './scatter/shared/veg-rules.ts'

test('scatter sandbox rules build the same tiles in a worker (world from its options) as on the main thread', () => {
  const world = createGlobeWorld()
  const lattice = new CoverLattice({ world })
  // The page: the live World and its cover reader. A worker: the shared options (cloned) and its own cover lattice.
  const main = new Map<string, unknown>([
    [VEG_WORLD, world],
    [VEG_COVER, (x: number, z: number) => lattice.sample(x, z)]
  ])
  const worker = new Map<string, unknown>([
    [VEG_WORLD, structuredClone({ options: world.options, version: world.version })]
  ])
  const sight = {
    camX: 87,
    camZ: 21,
    corridorEndX: 63,
    corridorEndZ: 45,
    tallRadius: 15,
    smallRadius: 5,
    corridorRadius: 9.5
  }
  const veg = (species: string, share: number) => ({
    rule: 'veg',
    params: { sight, camOverride: false, trees: ['oak', 'beech', 'spruce'], species, share }
  })
  let placed = 0
  for (const [x0, z0] of [
    [64, 0],
    [-128, 192],
    [320, -256]
  ]) {
    const job: ScatterTileJob = {
      x0,
      z0,
      size: 64,
      seed: 3,
      terrain: { rule: 'world' },
      voxel: { voxel: 0, voxelSize: 1 },
      heightCells: 16,
      maxDeviation: 0.05,
      groups: [
        {
          key: 'canopy',
          layers: [
            { ...DEFAULT_PLACEMENT, name: 'oak#0', group: 'canopy', spacing: 6, density: veg('oak', 0.5) },
            { ...DEFAULT_PLACEMENT, name: 'spruce#0', group: 'canopy', spacing: 6, density: veg('spruce', 0.5) }
          ]
        },
        { key: 'fern', layers: [{ ...DEFAULT_PLACEMENT, name: 'fern#0', spacing: 2, density: veg('fern', 0.4) }] }
      ]
    }
    const a = buildScatterTile(job, VEG_RULES, main)
    assert.deepEqual(buildScatterTile(job, VEG_RULES, worker), a, `tile ${x0},${z0}`)
    placed += a.flat().reduce((n, d) => n + d.length, 0)
  }
  assert.ok(placed > 0, 'the tiles hold instances')
})
