import { PerspectiveCamera, type InstancedBufferGeometry, type Mesh } from 'three/webgpu'
import { Grass } from 'threejs-grass'
import type { HeightFn } from 'threejs-heightfield'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CoverLattice, setLandUseFactory, type World } from 'threejs-biomes'
import { DEFAULT_CORRIDOR_DRAW, corridorRibbons, SettlementLandUse, landUseFactory } from 'threejs-city'
import { DEFAULT_PLACEMENT, INSTANCE_STRIDE, buildScatterTile, type ScatterTileJob } from 'threejs-scatter'
import { createGlobeWorld, vegetationTerrain } from './shared/globe-world.ts'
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
  params: { sight, camOverride: false, trees: ['oak', 'beech', 'spruce'], saplings: ['oak', 'spruce'], species, share }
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
    { key: 'fern', layers: [{ ...DEFAULT_PLACEMENT, name: 'fern#0', spacing: 2, density: veg('fern', 0.4) }] },
    {
      key: 'herb',
      layers: [{ ...DEFAULT_PLACEMENT, name: 'forestHerb#0', spacing: 1.6, density: veg('forestHerb', 1) }]
    },
    {
      key: 'sapling',
      layers: [
        { ...DEFAULT_PLACEMENT, name: 'sapling:oak#0', group: 'sapling', spacing: 5, density: veg('sapling:oak', 1) },
        {
          ...DEFAULT_PLACEMENT,
          name: 'sapling:spruce#0',
          group: 'sapling',
          spacing: 5,
          density: veg('sapling:spruce', 1)
        }
      ]
    }
  ]
})

/**
 * Builds each tile as the page does (live World, its cover reader) and as a worker does (cloned share); both agree.
 * Returns the instances placed, and those of the understory herb.
 */
function buildBoth(world: World, tiles: number[][]): [placed: number, herbs: number] {
  const lattice = new CoverLattice({ world })
  const main = new Map<string, unknown>([
    [VEG_WORLD, world],
    [VEG_COVER, (x: number, z: number) => lattice.sample(x, z)]
  ])
  const share = { options: world.options, version: world.version, landUse: world.landUse?.data }
  const worker = new Map<string, unknown>([[VEG_WORLD, structuredClone(share)]])
  let placed = 0
  let herbs = 0
  for (const [x0, z0] of tiles) {
    const a = buildScatterTile(tileJob(x0, z0), VEG_RULES, main)
    assert.deepEqual(buildScatterTile(tileJob(x0, z0), VEG_RULES, worker), a, `tile ${x0},${z0}`)
    placed += a.flat().reduce((n, d) => n + d.length, 0)
    herbs += a[2][0].length
  }
  return [placed, herbs]
}

test('scatter sandbox rules build the same tiles in a worker (world from its options) as on the main thread', () => {
  const [placed, herbs] = buildBoth(createGlobeWorld(), [
    [64, 0],
    [-128, 192],
    [320, -256],
    [0, 512] // under the deciduous forest's closed canopy
  ])
  assert.ok(placed > 0, 'the tiles hold instances')
  assert.ok(herbs > 0, 'the understory grows under the canopy')
})

test('worker tiles clear the land-use corridors the main thread clears', () => {
  setLandUseFactory(landUseFactory) // what the demos' world worker registers
  const tiles = [
    [-896, -640],
    [-960, -704]
  ]
  const [wild] = buildBoth(createGlobeWorld(), tiles)
  const world = createGlobeWorld()
  world.landUse = new SettlementLandUse(world, { population: { seed: 11 } })
  const [settled] = buildBoth(world, tiles)
  assert.ok(settled < wild, `land use clears instances (${settled} of ${wild})`)
})

test('marsh and dry washes shape the sandbox scatter, the same in a worker as on the main thread', () => {
  // Positions (x, z) of one species' instances in a tile.
  const count = (world: World, x0: number, z0: number, species: string) => {
    const job = tileJob(x0, z0)
    job.groups = [
      { key: 'k', layers: [{ ...DEFAULT_PLACEMENT, name: `${species}#0`, spacing: 2, density: veg(species, 1) }] }
    ]
    const [[data]] = buildScatterTile(job, VEG_RULES, new Map<string, unknown>([[VEG_WORLD, world]]))
    const out: { x: number; y: number; z: number }[] = []
    for (let o = 0; o < data.length; o += INSTANCE_STRIDE)
      out.push({ x: data[o + 12], y: data[o + 13], z: data[o + 14] })
    return out
  }
  const wet = createGlobeWorld({ creeks: { enabled: true } })
  const dry = createGlobeWorld()
  // A pond with a marsh shore at about (728, -440), and dry washes in the badlands at about (3264, 2272).
  assert.ok(
    buildBoth(wet, [
      [704, -480],
      [3232, 2240]
    ])[0] > 0
  )
  // Marsh: sedge tussocks, fewer rocks than the same ground without creeks.
  const tussocks = [count(wet, 704, -480, 'sedge').length, count(dry, 704, -480, 'sedge').length]
  const rocks = [count(wet, 704, -480, 'rock').length, count(dry, 704, -480, 'rock').length]
  assert.ok(tussocks[0] > tussocks[1], `tussocks ${tussocks[0]} in marsh vs ${tussocks[1]}`)
  assert.ok(rocks[0] < rocks[1], `rocks ${rocks[0]} in marsh vs ${rocks[1]}`)
  // A dry wash bed keeps its rocks and nothing else.
  let bed = 0
  for (const species of ['rock', 'sagebrush', 'creosote']) {
    const instances = count(wet, 3232, 2240, species)
    for (const d of instances) {
      const s = wet.sample(d.x, d.z)
      if (s.wash <= 0.5) continue
      assert.equal(species, 'rock', `${species} in a dry wash bed`)
      bed++
    }
  }
  assert.ok(bed > 0, `${bed} rocks in dry wash beds`)

  // Lily pads float on the pond's surface (the height rule's water level there), and nowhere on dry ground.
  const pads = count(wet, 704, -480, 'lilyPad')
  assert.ok(pads.length > 0, 'lily pads on the pond')
  for (const d of pads) {
    const s = wet.sample(d.x, d.z)
    assert.ok(s.waterLevel > s.elevation && Math.abs(d.y - s.waterLevel) < 0.05, `pad at ${d.y} on ${s.waterLevel}`)
  }
  assert.equal(count(dry, 704, -480, 'lilyPad').length, 0, 'no pond without creeks')
})

test('on worker tiles waterside plants line the creeks, brambles crowd stand edges and bracken fills clearings', () => {
  const world = createGlobeWorld({ creeks: { enabled: true } })
  const lattice = new CoverLattice({ world })
  const shared = new Map<string, unknown>([
    [VEG_WORLD, world],
    [VEG_COVER, (x: number, z: number) => lattice.sample(x, z)]
  ])
  const instances = (x0: number, z0: number, species: string, spacing: number) => {
    const job = tileJob(x0, z0)
    job.groups = [
      { key: 'k', layers: [{ ...DEFAULT_PLACEMENT, name: `${species}#0`, spacing, density: veg(species, 1) }] }
    ]
    const [[data]] = buildScatterTile(job, VEG_RULES, shared)
    const out: { x: number; z: number }[] = []
    for (let o = 0; o < data.length; o += INSTANCE_STRIDE) out.push({ x: data[o + 12], z: data[o + 14] })
    return out
  }
  // Sedge and willow stand within their creek's riparian strip (or marsh), never away from water.
  let near = 0
  for (const [x0, z0] of [
    [704, -480],
    [640, -448],
    [768, -512]
  ])
    for (const species of ['sedge', 'willow']) {
      for (const d of instances(x0, z0, species, species === 'sedge' ? 1.2 : 8)) {
        const creek = world.creekAt(d.x, d.z)
        const wet = creek.distance < creek.riparian || world.sample(d.x, d.z).marsh > 0
        assert.ok(wet, `${species} at ${d.x}, ${d.z} is by water`)
        near++
      }
    }
  assert.ok(near > 0, 'waterside plants grow')

  // Brambles stand in or by a stand and crowd its edge (a 0.2-cover margin) over its deep shade; bracken keeps to
  // clearings, where half the light or more reaches the ground.
  const edge = instances(1280, 128, 'bramble', 3)
  const deep = instances(0, 512, 'bramble', 3)
  for (const d of [...edge, ...deep]) assert.ok(lattice.sample(d.x, d.z) > 0.02, `bramble at ${d.x}, ${d.z} by a stand`)
  assert.ok(edge.length > 2 * deep.length, `${edge.length} brambles at the edge, ${deep.length} deep in`)
  const bracken = instances(1280, 128, 'bracken', 1.8)
  assert.ok(bracken.length > 0, 'bracken grows in the clearing')
  for (const d of bracken) assert.ok(lattice.sample(d.x, d.z) < 0.5, `bracken at ${d.x}, ${d.z} in the open`)
})

test('pond-bank roots follow their sampled radial without deleting dry-shore vegetation (common 151)', () => {
  const world = createGlobeWorld({ seed: 11, creeks: { enabled: true } })
  const radius = world.options.radius
  const camera = new PerspectiveCamera()
  camera.position.set(-1294, 262, 80)
  const dryHeight = (x: number, z: number) => {
    const s = world.sample(x, z)
    return Number.isNaN(s.waterLevel) ? s.elevation : NaN
  }
  const grassRoots = (terrain: HeightFn) => {
    const grass = new Grass({ camera, terrain, tileSize: 12, maxDistance: 18, density: 3, maxSlope: 0.85 })
    grass.update(Infinity)
    const out: number[][] = []
    for (const mesh of grass.object.children) {
      const g = (mesh as Mesh<InstancedBufferGeometry>).geometry
      const a = g.getAttribute('aOffset')
      for (let i = 0; i < g.instanceCount; i++)
        out.push([mesh.position.x + a.getX(i), a.getY(i), mesh.position.z + a.getZ(i)])
    }
    grass.dispose()
    return out
  }
  const sedgeRoots = (project: boolean) => {
    const job = tileJob(-1320, 48)
    job.groups = [
      { key: 'k', layers: [{ ...DEFAULT_PLACEMENT, name: 'sedge#0', spacing: 1, density: veg('sedge', 1) }] }
    ]
    const shared = new Map<string, unknown>([[VEG_WORLD, world]])
    const sample = VEG_RULES.height!.world(null, shared)
    if (!project) delete sample.projectRoot
    const [[data]] = buildScatterTile(job, { ...VEG_RULES, height: { world: () => sample } }, shared)
    const out: number[][] = []
    for (let o = 0; o < data.length; o += INSTANCE_STRIDE) out.push([data[o + 12], data[o + 13], data[o + 14]])
    return out
  }
  for (const [original, projected] of [
    [grassRoots(dryHeight), grassRoots(vegetationTerrain(world, dryHeight))],
    [sedgeRoots(false), sedgeRoots(true)]
  ]) {
    assert.equal(projected.length, original.length)
    let displaced = 0
    for (let i = 0; i < original.length; i++) {
      const [x, y, z] = original[i]
      if (x < -1295 || x > -1275 || z < 72 || z > 88) continue
      const level = world.wetlandAt(x, z).pond
      if (!Number.isFinite(level)) continue
      const [X, Y, Z] = projected[i]
      const shell = Math.hypot(X, radius + Y, Z)
      assert.ok(shell >= radius + level - 0.001, 'plant above pond')
      assert.ok(Math.hypot((X * radius) / shell - x, (Z * radius) / shell - z) < 0.001, 'same sampled radial')
      assert.ok(Math.abs(Math.hypot(x, radius + y, z) - shell) < 0.001, 'preserves elevation')
      // Back-project both roots into the water field: the old one stood over the pond,
      // the new one must be on the sampled shore, with the same height and density.
      if (Number.isFinite(world.sample((x * radius) / shell, (z * radius) / shell).waterLevel)) displaced++
      assert.ok(Number.isNaN(world.sample((X * radius) / shell, (Z * radius) / shell).waterLevel))
    }
    assert.ok(displaced > 0, 'the fixture reproduces the misplaced roots before projection')
  }
})

test('shared vegetation and city road edges follow the sampled terrain radial to 20 km (common 152)', () => {
  const world = createGlobeWorld()
  const r = world.options.radius
  const terrain = vegetationTerrain(world, world.height)
  for (const d of [500, 2000, 8000, 16000, 20000]) {
    for (const side of [-1, 1]) {
      const x = side * d * 0.8
      const z = d * 0.6
      const y = terrain(x, z)
      const point = { x, y, z }
      terrain.projectRoot!(point)
      const center = z + DEFAULT_CORRIDOR_DRAW.surface.road / 2
      const road = corridorRibbons(
        [
          {
            key: 'probe',
            type: 'road',
            from: 'a',
            to: 'b',
            length: 10,
            points: [
              [x, center],
              [x + 10, center]
            ]
          }
        ],
        world.frame
      )
      // The first station's left edge and the vegetation root sample the same field location.
      // Recover the rendered radius and the base point independently of the projection helper.
      for (const [a, b, c, lift] of [
        [point.x, point.y, point.z, 0],
        [road.position[0], road.position[1], road.position[2], DEFAULT_CORRIDOR_DRAW.lift]
      ]) {
        const radius = Math.hypot(a, r + b, c)
        assert.ok(Math.abs(radius - Math.hypot(x, r + y + lift, z)) < 0.05)
        assert.ok(Math.hypot((a * r) / radius - x, (c * r) / radius - z) < 0.05)
      }
    }
  }
})

test('generated grass and scatter roots stay on the sampled globe through 20 km', () => {
  const world = createGlobeWorld()
  const terrain = vegetationTerrain(world, world.height)
  const r = world.options.radius
  const check = (x: number, y: number, z: number) => {
    const radius = Math.hypot(x, r + y, z)
    const fx = (x * r) / radius
    const fz = (z * r) / radius
    const error = Math.abs(radius - Math.hypot(fx, r + world.height(fx, fz), fz))
    assert.ok(error < 0.05, `root at ${x},${z} missed terrain by ${error} m`)
  }
  for (const x of [500, 2000, 8000, 16000, 20000]) {
    const camera = new PerspectiveCamera()
    camera.position.set(x, terrain(x, 0) + 1, 0)
    const grass = new Grass({
      camera,
      terrain,
      tileSize: 8,
      maxDistance: 12,
      density: 1,
      maxSlope: Infinity,
      minAltitude: -Infinity,
      maxAltitude: Infinity
    })
    grass.update(Infinity)
    let blades = 0
    for (const mesh of grass.object.children) {
      const g = (mesh as Mesh<InstancedBufferGeometry>).geometry
      const a = g.getAttribute('aOffset')
      for (let i = 0; i < g.instanceCount; i++) {
        check(mesh.position.x + a.getX(i), a.getY(i), mesh.position.z + a.getZ(i))
        blades++
      }
    }
    grass.dispose()
    assert.ok(blades > 0, `grass at ${x}`)
    const job = tileJob(x - 32, -32)
    job.heightCells = 0
    job.groups = [{ key: 'oak', layers: [{ ...DEFAULT_PLACEMENT, name: 'oak' }] }]
    const [[data]] = buildScatterTile(job, { height: { world: () => terrain } }, new Map())
    assert.ok(data.length > 0, `scatter at ${x}`)
    for (let i = 0; i < data.length; i += INSTANCE_STRIDE) check(data[i + 12], data[i + 13], data[i + 14])
  }
})
