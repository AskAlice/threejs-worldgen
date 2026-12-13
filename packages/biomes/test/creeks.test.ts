import assert from 'node:assert/strict'
import test from 'node:test'
import {
  biomesJobs,
  CreekEnd,
  creekSegments,
  creekTile,
  CreekTiles,
  createSample,
  SEGMENT_STRIDE,
  World,
  WorldWorkers,
  type CreekTile,
  type WorldInput
} from '../src/index.ts'
import { channelWorker } from './channel-worker.ts'

const INPUT: WorldInput = { seed: 11, creeks: { enabled: true } }
const DC = [1, 1, 0, -1, -1, -1, 0, 1]
const DR = [0, 1, 1, 1, 0, -1, -1, -1]

/** Lattice cell (gx, gz) of point `q` of `tile`, and of the next lattice point down its creek. */
function cells(world: World, tile: CreekTile, q: number) {
  const N = Math.round(world.options.creeks.tileSize / world.options.creeks.cellSize)
  const gx = tile.x * N + (tile.cell[q] % N)
  const gz = tile.z * N + Math.floor(tile.cell[q] / N)
  return { N, gx, gz, rx: gx + DC[tile.dir[q]], rz: gz + DR[tile.dir[q]] }
}

/** Every segment of tiles x0…x1 × z0…z1, as arrays of {@link SEGMENT_STRIDE} numbers. */
function segments(world: World, x0: number, x1: number, z0: number, z1: number) {
  const out: Float64Array[] = []
  for (let z = z0; z <= z1; z++)
    for (let x = x0; x <= x1; x++) {
      const s = creekSegments(world, x, z)
      for (let o = 0; o < s.length; o += SEGMENT_STRIDE) out.push(s.subarray(o, o + SEGMENT_STRIDE))
    }
  return out
}

test('creek tiles are the same whichever is built first, and creeks run on across tile edges without seams', () => {
  const a = new World(INPUT)
  const b = new World(INPUT)
  const keys: [number, number][] = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1]
  ]
  const first = keys.map(([x, z]) => creekTile(a, x, z))
  const last = [...keys].reverse().map(([x, z]) => creekTile(b, x, z))
  assert.deepEqual(first, last.reverse())
  for (const t of first) assert.ok(t.count > 20, `${t.count} creek points`)

  // Walk across the shared edge (x = 1024 m) along every creek segment that crosses it.
  const edge = 1024
  let crossings = 0
  for (const s of segments(a, 0, 1, 0, 1)) {
    const [ax, az] = [s[0], s[1]]
    const [bx, bz] = [s[8], s[9]]
    // Lattice-straight creeks put points right on the edge (owned by the tile past it).
    if (Math.floor(ax / edge) === Math.floor(bx / edge)) continue
    crossings++
    const z = az + ((bz - az) * (edge - ax)) / (bx - ax)
    const dz = ((bz - az) / (bx - ax)) * 0.01
    const before = a.creekAt(edge - 0.01, z - dz)
    const after = b.creekAt(edge + 0.01, z + dz)
    assert.ok(before.distance < 0.05 && after.distance < 0.05, `on the creek at z ${z}`)
    assert.ok(Math.abs(before.surface - after.surface) < 0.01, `surface ${before.surface} | ${after.surface}`)
    assert.ok(Math.abs(before.width - after.width) < 0.01, `width ${before.width} | ${after.width}`)
    assert.ok(Math.abs(before.depth - after.depth) < 0.01, `depth ${before.depth} | ${after.depth}`)
    // Both worlds (built in opposite orders) answer the same on either side.
    assert.deepEqual(b.creekAt(edge - 0.01, z - dz), before)
    assert.deepEqual(a.creekAt(edge + 0.01, z + dz), after)
  }
  assert.ok(crossings >= 2, `${crossings} creeks cross the tile edge`)
})

test('creek tiles built on the worker pool match tiles built on this thread', async (t) => {
  const pool = new WorldWorkers({ createWorker: () => channelWorker(biomesJobs), count: 2 })
  t.after(() => pool.dispose())
  const world = new World(INPUT)
  const tiles = new CreekTiles({ world, pool })
  t.after(() => tiles.dispose())
  await tiles.request(1024, 512, 600) // tiles (0, 0) and (1, 0), on separate workers
  const here = new World(INPUT)
  for (const [x, z] of [
    [0, 0],
    [1, 0]
  ]) {
    const built = creekTile(world, x, z) // from the pool: already in the cache
    assert.deepEqual(built, creekTile(here, x, z))
  }
  for (const [x, z] of [
    [1000, 300],
    [1030, 700],
    [200, 200]
  ])
    assert.deepEqual(world.creekAt(x, z), here.creekAt(x, z))
})

test('creekAt gives distance, width, depth, bed, surface, catchment and flow of the nearest creek', () => {
  const world = new World(INPUT)
  const o = world.options.creeks
  const tile = creekTile(world, 0, 0)
  let checked = 0
  for (const s of segments(world, 0, 0, 0, 0)) {
    const dx = s[8] - s[0]
    const dz = s[9] - s[1]
    const len = Math.hypot(dx, dz)
    if (len < 8) continue
    // 0.3 m off the middle of the segment, to its left.
    const x = s[0] + dx / 2 - (dz / len) * 0.3
    const z = s[1] + dz / 2 + (dx / len) * 0.3
    const c = world.creekAt(x, z)
    if (Math.abs(c.distance - 0.3) > 1e-6) continue // another creek's segment is nearer (a confluence)
    checked++
    assert.ok(c.width >= o.minWidth - 1e-6 && c.width <= o.maxWidth + 1e-6, `width ${c.width}`)
    assert.ok(c.depth >= o.minDepth - 1e-6, `depth ${c.depth}`)
    assert.ok(Math.abs(c.bed - (c.surface - o.fill * c.depth)) < 1e-9)
    assert.ok(c.area >= o.sourceArea * 0.999 && c.area <= o.maxArea * 1.001, `area ${c.area}`)
    assert.ok(Math.abs(Math.hypot(c.flowX, c.flowZ) - 1) < 1e-9)
    assert.ok((c.flowX * dx + c.flowZ * dz) / len > 0.999, 'flow points downstream')
    assert.ok(c.slope >= 0)
    assert.ok(c.riparian >= o.riparian[0] / 2 - 1e-6 && c.riparian <= o.riparian[1] / 2 + 1e-6)
    assert.ok(c.surface <= Math.max(s[4], s[12]) + 1e-9 && c.surface >= Math.min(s[4], s[12]) - 1e-9)
  }
  assert.ok(checked > tile.count / 2, `${checked} of ${tile.count} segments checked`)

  // Far from every creek there is none; with creeks off there never is.
  let far = 0
  for (let z = 8; z < 1024; z += 64)
    for (let x = 8; x < 1024; x += 64) if (world.creekAt(x, z).distance === Infinity) far++
  assert.ok(far > 50, `${far} points away from creeks`)
  const off = new World({ seed: 11 })
  assert.equal(off.creekAt(tile.px[0], tile.pz[0]).distance, Infinity)
})

test('creek water never rises downstream and ends at or above the river or sea it runs into', () => {
  const world = new World(INPUT)
  const o = world.options.creeks
  const s = createSample(8)
  let links = 0
  let crossTile = 0
  let joinsRiver = 0
  let joinsSea = 0
  for (let tz = -1; tz <= 1; tz++)
    for (let tx = -1; tx <= 1; tx++) {
      const tile = creekTile(world, tx, tz)
      for (let q = 0; q < tile.count; q++) {
        const { N, rx, rz } = cells(world, tile, q)
        if (tile.end[q] === CreekEnd.Water) {
          assert.ok(tile.surface[q] >= tile.joins[q], `surface ${tile.surface[q]} below the water ${tile.joins[q]}`)
          world.sample(rx * o.cellSize, rz * o.cellSize, s)
          assert.ok(!Number.isNaN(s.waterLevel), 'runs into water')
          if (s.river > 0) joinsRiver++
          else joinsSea++
        }
        if (tile.end[q] !== CreekEnd.Continues) continue
        const ox = Math.floor(rx / N)
        const oz = Math.floor(rz / N)
        const owner = creekTile(world, ox, oz)
        const r = owner.index[(rz - oz * N) * N + rx - ox * N]
        if (r < 0) continue
        links++
        if (owner === tile) assert.ok(tile.surface[r] <= tile.surface[q], 'surface rises downstream in a tile')
        else {
          crossTile++
          // ponytail: each tile routes its own 512 m halo, so a creek whose upstream cut lies past the next tile's
          // halo can enter it up to maxBreach higher (~2 % of tile-edge links); `halo` trades build time for fewer.
          assert.ok(owner.surface[r] - tile.surface[q] <= o.maxBreach, 'rise across a tile edge beyond maxBreach')
        }
      }
    }
  assert.ok(links > 300 && crossTile >= 5, `${links} links, ${crossTile} across tile edges`)
  assert.ok(joinsRiver > 0 && joinsSea > 0, `${joinsRiver} creeks join rivers, ${joinsSea} the sea`)

  // What creekAt, carving and drawing read: every segment's water falls from its start to its end.
  for (const seg of segments(world, -1, 1, -1, 1)) assert.ok(seg[12] <= seg[4])
})

test('creeks cut channels into the terrain, hold water in them and are band limited by vertex spacing', () => {
  const world = new World(INPUT)
  const plain = new World({ seed: 11 })
  const tile = creekTile(world, 0, 0)
  const s = createSample(8)
  const p = createSample(8)
  let cut = 0
  let wet = 0
  for (let q = 0; q < tile.count; q++) {
    const [x, z] = [tile.px[q], tile.pz[q]]
    world.sampleAt(x, 0, z, s, 0, 0.5)
    plain.sampleAt(x, 0, z, p, 0, 0.5)
    const c = world.creekAt(x, z)
    if (c.distance > 0.01) continue
    cut += p.elevation - s.elevation
    assert.ok(s.elevation <= c.surface + 1e-9, 'channel floor under the water')
    assert.ok(s.waterLevel >= s.elevation)
    if (s.creek === 1) wet++
    // Vertices 20 m apart cannot draw a 0.6–3 m creek: the terrain is left as it is.
    world.sampleAt(x, 0, z, s, 0, 20)
    plain.sampleAt(x, 0, z, p, 0, 20)
    assert.equal(s.elevation, p.elevation)
    assert.equal(s.creek, 0)
  }
  assert.ok(cut / tile.count > 0.2, `mean cut ${cut / tile.count} m`)
  assert.ok(wet > tile.count * 0.9, `${wet} of ${tile.count} creek points wet`)

  // Away from creeks the terrain is untouched.
  for (const [x, z] of [
    [8, 8],
    [520, 40],
    [1000, 1000]
  ]) {
    if (world.creekAt(x, z).distance !== Infinity) continue
    assert.equal(world.sampleAt(x, 0, z, s, 0, 0.5).elevation, plain.sampleAt(x, 0, z, p, 0, 0.5).elevation)
  }
})

test('riparian strips raise cover along creeks; the channel itself is bare', () => {
  const world = new World(INPUT)
  const without = new World({ ...INPUT, cover: { riparian: 0 } })
  const tile = creekTile(world, 0, 0)
  let strip = 0
  let gained = 0
  let raised = 0
  for (let q = 0; q < tile.count; q++) {
    const [x, z] = [tile.px[q], tile.pz[q]]
    assert.equal(world.coverAt(x, z).cover, 0, 'no trees in the channel')
    // 6 m off the creek, across its flow.
    const c = world.coverAt(x - tile.tz[q] * 6, z + tile.tx[q] * 6)
    const w = without.coverAt(x - tile.tz[q] * 6, z + tile.tx[q] * 6)
    if (c.riparian === 0) continue
    strip++
    gained += c.cover - w.cover
    if (c.cover > w.cover) raised++
    assert.ok(c.cover >= w.cover, 'riparian cover only adds')
  }
  assert.ok(strip > tile.count / 2, `${strip} of ${tile.count} bank points in a strip`)
  assert.ok(raised > strip / 4 && gained / strip > 0.05, `${raised} of ${strip} raised, mean +${gained / strip}`)
})
