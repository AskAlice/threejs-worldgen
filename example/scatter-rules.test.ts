import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CoverLattice, setLandUseFactory, type World } from 'threejs-biomes'
import { SettlementLandUse, landUseFactory } from 'threejs-city'
import { DEFAULT_PLACEMENT, buildScatterTile, type ScatterTileJob } from 'threejs-scatter'
import { createGlobeWorld } from './shared/globe-world.ts'
import { VEG_COVER, VEG_RULES, VEG_WORLD } from './scatter/shared/veg-rules.ts'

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
const tileJob = (x0: number, z0: number): ScatterTileJob => ({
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
})

/** Builds each tile as the page does (live World, its cover reader) and as a worker does (cloned share); both agree. */
function buildBoth(world: World, tiles: number[][]): number {
  const lattice = new CoverLattice({ world })
  const main = new Map<string, unknown>([
    [VEG_WORLD, world],
    [VEG_COVER, (x: number, z: number) => lattice.sample(x, z)]
  ])
  const share = { options: world.options, version: world.version, landUse: world.landUse?.data }
  const worker = new Map<string, unknown>([[VEG_WORLD, structuredClone(share)]])
  let placed = 0
  for (const [x0, z0] of tiles) {
    const a = buildScatterTile(tileJob(x0, z0), VEG_RULES, main)
    assert.deepEqual(buildScatterTile(tileJob(x0, z0), VEG_RULES, worker), a, `tile ${x0},${z0}`)
    placed += a.flat().reduce((n, d) => n + d.length, 0)
  }
  return placed
}

test('scatter sandbox rules build the same tiles in a worker (world from its options) as on the main thread', () => {
  const placed = buildBoth(createGlobeWorld(), [
    [64, 0],
    [-128, 192],
    [320, -256]
  ])
  assert.ok(placed > 0, 'the tiles hold instances')
})

test('worker tiles clear the land-use corridors the main thread clears', () => {
  setLandUseFactory(landUseFactory) // what the demos' world worker registers
  const tiles = [
    [-896, -640],
    [-960, -704]
  ]
  const wild = buildBoth(createGlobeWorld(), tiles)
  const world = createGlobeWorld()
  world.landUse = new SettlementLandUse(world, { population: { seed: 11 } })
  const settled = buildBoth(world, tiles)
  assert.ok(settled < wild, `land use clears instances (${settled} of ${wild})`)
})
