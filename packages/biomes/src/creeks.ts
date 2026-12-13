/**
 * Creeks: the small channels that form wherever enough ground drains to one place. Flow is routed on a world-anchored
 * lattice (16 m by default) in **creek tiles** of 1 km with a 512 m halo of context (Priority-Flood, D8 and flow
 * accumulation from `threejs-heightfield`), so creeks run downhill on the real terrain, merge, grow with their
 * catchment and end in the sea, in the world's noise rivers or in a pit too deep to cut through.
 *
 * Every tile is a pure function of the world's settings and its key: any thread builds the same bytes. A tile owns the
 * creek points of its core; a creek's values at a point always come from the tile that owns it, so creeks continue
 * across tile edges without seams whichever tiles are built first, and wherever.
 *
 * {@link creekAt} (also `world.creekAt`) answers distance, width, depth, bed, water surface, catchment and flow
 * direction of the nearest creek. With `creeks.enabled`, `World.sampleAt` cuts the channels into the terrain (band
 * limited by the sampling's vertex spacing), reports their water in `waterLevel` and their wet ground in `creek`, and
 * the cover field raises cover along their riparian strips. Tiles build on demand on any thread; {@link CreekTiles}
 * builds them ahead on the shared worker pool instead.
 *
 * On a planet creeks live on the lattice of the world's main frame (`world.frame`, around `origin`), within 60° of it.
 *
 * @module
 */
import { fillDepressions, flowAccumulation, flowReceivers, monotoneBed } from 'threejs-heightfield'
import { clamp, smoothstep } from './noise.ts'
import { createSample, type World, type WorldSample } from './world.ts'
import { isJobCancelled, jobKind, type WorldWorkers } from './world-workers.ts'

/** Creek settings (`world.options.creeks`). */
export interface CreekOptions {
  /** Turn creeks on (routing, carving, cover). Off by default: every tile costs routing work wherever it is sampled. */
  enabled: boolean
  /** Catchment where a creek starts, m². */
  sourceArea: number
  /** Catchment where creek size stops growing, m² (larger catchments need more context than a tile's halo). */
  maxArea: number
  /** Routing lattice spacing, metres. */
  cellSize: number
  /** Creek tile width, metres (rounded to whole cells). */
  tileSize: number
  /** Context routed around each tile, metres: creeks are seamless when this is at least their effect distance. */
  halo: number
  /** Width = `widthFactor · √(catchment / 1 km²)` metres, clamped to `minWidth` … `maxWidth`. */
  widthFactor: number
  /** Narrowest creek, metres. */
  minWidth: number
  /** Widest creek, metres. */
  maxWidth: number
  /** Channel depth = `max(minDepth, depthFactor · width)`, metres. */
  depthFactor: number
  /** Shallowest channel, metres. */
  minDepth: number
  /** Share of the channel depth that holds water (0 = dry wash, 1 = brim full). */
  fill: number
  /** Rise per metre of the gully walls cut into ground higher than the banks. */
  bankSlope: number
  /** Deepest cut below the banks a creek makes to get through a rim; deeper pits end the creek, metres. */
  maxBreach: number
  /** Riparian strip width (both banks together) at `sourceArea` and at `maxArea`, metres. */
  riparian: [number, number]
}

/** Default {@link CreekOptions}. */
export const DEFAULT_CREEKS: CreekOptions = {
  enabled: false,
  sourceArea: 40_000,
  maxArea: 250_000,
  cellSize: 16,
  tileSize: 1024,
  halo: 512,
  widthFactor: 4,
  minWidth: 0.6,
  maxWidth: 3,
  depthFactor: 0.12,
  minDepth: 0.3,
  fill: 0.7,
  bankSlope: 0.6,
  maxBreach: 2,
  riparian: [20, 80]
}

/** Everything {@link creekAt} knows about the nearest creek. Reuse one object across calls (pass it as `out`). */
export interface CreekSample {
  /** Distance to the creek's centreline, metres; `Infinity` where no creek is within its riparian strip. */
  distance: number
  /** Channel width, metres. */
  width: number
  /** Channel depth below its banks, metres. */
  depth: number
  /** Bed height (raw elevation, as `WorldSample.elevation` before a planet frame's curvature drop). */
  bed: number
  /** Water surface height (same frame as `bed`). */
  surface: number
  /** Catchment draining through here, m², clamped at `maxArea`. */
  area: number
  /** Unit vector pointing downstream, x. */
  flowX: number
  /** Unit vector pointing downstream, z. */
  flowZ: number
  /** Fall of the water surface per metre downstream. */
  slope: number
  /** Half-width of the riparian strip, metres. */
  riparian: number
}

/** Creates an empty {@link CreekSample} (no creek). */
export function createCreekSample(): CreekSample {
  return {
    distance: Infinity,
    width: 0,
    depth: 0,
    bed: NaN,
    surface: NaN,
    area: 0,
    flowX: 0,
    flowZ: 0,
    slope: 0,
    riparian: 0
  }
}

/** What a creek point's channel does after it (`CreekTile.end`). */
export const CreekEnd = {
  /** Continues to the next creek point downstream. */
  Continues: 0,
  /** Ends here: a pit too deep to breach, or a pond. */
  Sink: 1,
  /** Runs into the sea or a river at its next lattice point. */
  Water: 2
} as const

/**
 * One built creek tile: the creek points it owns (its core lattice points with enough catchment), as plain typed
 * arrays, transferable from a worker.
 */
export interface CreekTile {
  /** Tile column. */
  x: number
  /** Tile row. */
  z: number
  /** World version it was built from. */
  version: number
  /** Creek points owned. */
  count: number
  /** Per core cell (row-major, `cells²`): index of its creek point, or −1. */
  index: Int32Array
  /** Per point: core cell index. */
  cell: Int32Array
  /** Per point: position (local x, z, metres), smoothed along the creek. */
  px: Float64Array
  pz: Float64Array
  /** Per point: unit downstream tangent (x, z). */
  tx: Float32Array
  tz: Float32Array
  /** Per point: water surface height. */
  surface: Float64Array
  /** Per point: width, depth, catchment (clamped) and riparian half-width. */
  width: Float32Array
  depth: Float32Array
  area: Float32Array
  /** Per point: D8 direction to the next lattice point (0…7, see `DC`/`DR`). */
  dir: Int8Array
  /** Per point: what follows ({@link CreekEnd}). */
  end: Uint8Array
  /** Per point: the water level its creek joins, for {@link CreekEnd.Water}; NaN otherwise. */
  joins: Float64Array
  /** Segment hash: per bucket, `bucketStart[b] … bucketStart[b + 1]` indexes `bucketItems` (point indices). */
  bucketStart: Int32Array
  bucketItems: Int32Array
}

// D8 neighbour offsets, as in threejs-heightfield's routing.
const DC = [1, 1, 0, -1, -1, -1, 0, 1]
const DR = [0, 1, 1, 1, 0, -1, -1, -1]
/** Edge of a segment-hash bucket, metres. */
const BUCKET = 64
/** Most a smoothed creek point moves from its lattice point, metres per metre of cell size. */
const SMOOTH_REACH = 0.75
/** Gradient Priority-Flood+ε gives filled flats, metres per cell. */
const EPSILON = 1e-4
/** Depressions shallower than this are flats, not ponds, metres. */
const POND_DEPTH = 0.05
/** Planets: creeks reach this far from the main frame's origin (cosine of the angle). */
const FRAME_REACH = 0.5

/** Lattice cells per tile side and halo, and query reach, for creek settings. */
function layout(o: CreekOptions) {
  const cs = Math.max(1, o.cellSize)
  const cells = Math.max(4, Math.round(o.tileSize / cs))
  const halo = Math.max(2, Math.round(o.halo / cs))
  const reach = Math.max(o.riparian[1] / 2, gullyReach(o.maxWidth, Math.max(o.minDepth, o.depthFactor * o.maxWidth), o))
  // Bucket grid margin: a segment from an owned point reaches one cell (plus smoothing) past the core, and queries
  // look `reach` beyond it.
  const margin = Math.ceil((reach + cs * (1.5 + 2 * SMOOTH_REACH)) / BUCKET) * BUCKET
  const buckets = Math.ceil((cells * cs + 2 * margin) / BUCKET)
  return { cs, cells, halo, reach, margin, buckets }
}

// --- per-world cache -------------------------------------------------------------------------------

interface Cache {
  version: number
  l: ReturnType<typeof layout>
  tiles: Map<number, CreekTile>
  /** Lattice blocks of raw elevation and water level, `BLOCK²` points each, shared by neighbouring tiles' halos. */
  blocks: Map<number, Float32Array>
}

const BLOCK = 32
const MAX_TILES = 256
const MAX_BLOCKS = 2048
const caches = new WeakMap<World, Cache>()
/** Nonzero while a tile builds on this thread: its samples see the terrain before creeks cut it. */
let building = 0

function cacheOf(world: World): Cache {
  let c = caches.get(world)
  if (!c || c.version !== world.version) {
    c = { version: world.version, l: layout(world.options.creeks), tiles: new Map(), blocks: new Map() }
    caches.set(world, c)
  }
  return c
}

const key = (x: number, z: number) => (x + 32768) * 65536 + (z + 32768)

function remember<T>(map: Map<number, T>, k: number, value: T, max: number) {
  // ponytail: drops the oldest entry when full (insertion order); an LRU if tiles near the camera ever get evicted.
  if (map.size >= max) map.delete(map.keys().next().value as number)
  map.set(k, value)
}

/** The creek tile (`x`, `z`) of `world`, built on this thread if no one has built it yet. */
export function creekTile(world: World, x: number, z: number): CreekTile {
  const cache = cacheOf(world)
  const k = key(x, z)
  let tile = cache.tiles.get(k)
  if (!tile) {
    tile = buildCreekTile(world, x, z)
    remember(cache.tiles, k, tile, MAX_TILES)
  }
  return tile
}

/** Adds a tile built elsewhere (e.g. on the worker pool) to `world`'s cache; ignored if the world changed since. */
export function addCreekTile(world: World, tile: CreekTile): void {
  if (tile.version !== world.version) return
  remember(cacheOf(world).tiles, key(tile.x, tile.z), tile, MAX_TILES)
}

/** True if creek tile (`x`, `z`) of `world` is built on this thread. */
export function hasCreekTile(world: World, x: number, z: number): boolean {
  return cacheOf(world).tiles.has(key(x, z))
}

/** Raw elevation and water level of lattice point (gx, gz), through the block cache. */
function latticeBlock(world: World, cache: Cache, bx: number, bz: number): Float32Array {
  const k = key(bx, bz)
  let block = cache.blocks.get(k)
  if (block) return block
  const cs = Math.max(1, world.options.creeks.cellSize)
  const sphere = world.options.surface === 'sphere'
  const s = createSample(world.options.rules.maxBiomes)
  const p: [number, number, number] = [0, 0, 0]
  block = new Float32Array(BLOCK * BLOCK * 2)
  for (let j = 0; j < BLOCK; j++)
    for (let i = 0; i < BLOCK; i++) {
      const x = (bx * BLOCK + i) * cs
      const z = (bz * BLOCK + j) * cs
      if (sphere) {
        world.frame.basePoint(x, z, p)
        world.sampleAt(p[0], p[1], p[2], s, 2 * cs)
      } else world.sampleAt(x, 0, z, s, 2 * cs)
      block[(j * BLOCK + i) * 2] = s.elevation
      block[(j * BLOCK + i) * 2 + 1] = s.waterLevel
    }
  remember(cache.blocks, k, block, MAX_BLOCKS)
  return block
}

/** Raw elevation at local (x, z) with full detail, before creeks cut it. */
function fineHeight(world: World, x: number, z: number, s: WorldSample, p: [number, number, number]) {
  if (world.options.surface !== 'sphere') return world.sampleAt(x, 0, z, s).elevation
  world.frame.basePoint(x, z, p)
  return world.sampleAt(p[0], p[1], p[2], s).elevation
}

// --- tile build ------------------------------------------------------------------------------------

/**
 * Builds creek tile (`x`, `z`): routes the tile and its halo, and keeps the creek points of its core. A pure function
 * of the world's settings and the key (the same bytes on every thread).
 */
export function buildCreekTile(world: World, x: number, z: number): CreekTile {
  building++
  try {
    return build(world, x, z)
  } finally {
    building--
  }
}

function build(world: World, tx: number, tz: number): CreekTile {
  const o = world.options.creeks
  const cache = cacheOf(world)
  const { cs, cells: N, halo: H, buckets: NB, margin, reach } = cache.l
  const n = N + 2 * H
  const gx0 = tx * N - H
  const gz0 = tz * N - H
  const total = n * n

  // Heights and water on the lattice (sea and river cells are outlets).
  const h = new Float64Array(total)
  const water = new Float64Array(total)
  const outlets = new Uint8Array(total)
  for (let bz = Math.floor(gz0 / BLOCK); bz <= Math.floor((gz0 + n - 1) / BLOCK); bz++)
    for (let bx = Math.floor(gx0 / BLOCK); bx <= Math.floor((gx0 + n - 1) / BLOCK); bx++) {
      const block = latticeBlock(world, cache, bx, bz)
      for (let j = 0; j < BLOCK; j++) {
        const r = bz * BLOCK + j - gz0
        if (r < 0 || r >= n) continue
        for (let i = 0; i < BLOCK; i++) {
          const c = bx * BLOCK + i - gx0
          if (c < 0 || c >= n) continue
          const k = r * n + c
          h[k] = block[(j * BLOCK + i) * 2]
          water[k] = block[(j * BLOCK + i) * 2 + 1]
          outlets[k] = Number.isNaN(water[k]) ? 0 : 1
        }
      }
    }

  const filled = fillDepressions(h, n, n, EPSILON, -Infinity, outlets)
  const receivers = flowReceivers(filled, n, n, h, -Infinity, outlets)
  const { accumulation, order } = flowAccumulation(receivers, cs * cs)
  const mask = new Uint8Array(total)
  for (let k = 0; k < total; k++) mask[k] = accumulation[k] >= o.sourceArea && !outlets[k] ? 1 : 0

  // Sizes from the clamped catchment; the main donor of each creek cell (for smoothing and tangents).
  const width = new Float64Array(total)
  const depth = new Float64Array(total)
  const donor = new Int32Array(total).fill(-1)
  for (let k = 0; k < total; k++) {
    if (!mask[k]) continue
    const a = Math.min(accumulation[k], o.maxArea)
    width[k] = clamp(o.widthFactor * Math.sqrt(a / 1e6), o.minWidth, o.maxWidth)
    depth[k] = Math.max(o.minDepth, o.depthFactor * width[k])
    const r = receivers[k]
    if (r >= 0 && mask[r] && (donor[r] < 0 || accumulation[k] > accumulation[donor[r]])) donor[r] = k
  }

  // Smoothed positions, tangents and the full-detail ground under them.
  const px = new Float64Array(total)
  const pz = new Float64Array(total)
  const tanX = new Float32Array(total)
  const tanZ = new Float32Array(total)
  const levels = new Float64Array(total).fill(NaN)
  const fillDepth = new Float64Array(total)
  const s = createSample(world.options.rules.maxBiomes)
  const p: [number, number, number] = [0, 0, 0]
  const fill = clamp(o.fill, 0, 1)
  for (let k = 0; k < total; k++) {
    fillDepth[k] = filled[k] - h[k] - POND_DEPTH
    if (!mask[k]) continue
    const x = (gx0 + (k % n)) * cs
    const zz = (gz0 + Math.floor(k / n)) * cs
    const r = receivers[k]
    const u = donor[k]
    const dx = r >= 0 ? (gx0 + (r % n)) * cs : x
    const dz = r >= 0 ? (gz0 + Math.floor(r / n)) * cs : zz
    const ux = u >= 0 ? (gx0 + (u % n)) * cs : x
    const uz = u >= 0 ? (gz0 + Math.floor(u / n)) * cs : zz
    px[k] = 0.5 * x + 0.25 * (dx + ux)
    pz[k] = 0.5 * zz + 0.25 * (dz + uz)
    const tl = Math.hypot(dx - ux, dz - uz) || 1
    tanX[k] = (dx - ux) / tl
    tanZ[k] = (dz - uz) / tl
    levels[k] = fineHeight(world, px[k], pz[k], s, p) - (1 - fill) * depth[k]
  }

  // Water surface: never rising downstream, through shallow rims, and no lower than the water a creek runs into.
  const { bed: surface, end } = monotoneBed(levels, receivers, order, { mask, maxBreach: o.maxBreach, fillDepth })
  const floor = new Float64Array(total).fill(-Infinity)
  for (let q = order.length - 1; q >= 0; q--) {
    const k = order[q]
    if (Number.isNaN(surface[k]) || end[k]) continue
    const r = receivers[k]
    if (r < 0) continue
    floor[k] = outlets[r] ? water[r] : floor[r]
    if (surface[k] < floor[k]) surface[k] = floor[k]
  }

  // The core's creek points.
  const index = new Int32Array(N * N).fill(-1)
  const own: number[] = []
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const k = (j + H) * n + i + H
      if (Number.isNaN(surface[k])) continue
      index[j * N + i] = own.length
      own.push(k)
    }
  const count = own.length
  const t: CreekTile = {
    x: tx,
    z: tz,
    version: world.version,
    count,
    index,
    cell: new Int32Array(count),
    px: new Float64Array(count),
    pz: new Float64Array(count),
    tx: new Float32Array(count),
    tz: new Float32Array(count),
    surface: new Float64Array(count),
    width: new Float32Array(count),
    depth: new Float32Array(count),
    area: new Float32Array(count),
    dir: new Int8Array(count),
    end: new Uint8Array(count),
    joins: new Float64Array(count).fill(NaN),
    bucketStart: new Int32Array(NB * NB + 1),
    bucketItems: new Int32Array(0)
  }
  const lists: number[][] = Array.from({ length: NB * NB }, () => [])
  const bx0 = tx * N * cs - margin
  const bz0 = tz * N * cs - margin
  const pad = reach + 2 * SMOOTH_REACH * cs
  own.forEach((k, q) => {
    const c = (k % n) - H
    const rr = Math.floor(k / n) - H
    t.cell[q] = rr * N + c
    t.px[q] = px[k]
    t.pz[q] = pz[k]
    t.tx[q] = tanX[k]
    t.tz[q] = tanZ[k]
    t.surface[q] = surface[k]
    t.width[q] = width[k]
    t.depth[q] = depth[k]
    t.area[q] = Math.min(accumulation[k], o.maxArea)
    const r = receivers[k]
    let d = -1
    for (let e = 0; e < 8; e++) if (r === k + DR[e] * n + DC[e]) d = e
    t.dir[q] = d
    if (end[k] || r < 0 || (!outlets[r] && Number.isNaN(surface[r]))) t.end[q] = CreekEnd.Sink
    else if (outlets[r]) {
      t.end[q] = CreekEnd.Water
      t.joins[q] = water[r]
    }
    // Hash the segment's box (lattice ends, padded by smoothing and the query reach).
    const ax = (gx0 + (k % n)) * cs
    const az = (gz0 + Math.floor(k / n)) * cs
    const ex = d >= 0 ? ax + DC[d] * cs : ax
    const ez = d >= 0 ? az + DR[d] * cs : az
    const i0 = Math.max(0, Math.floor((Math.min(ax, ex) - pad - bx0) / BUCKET))
    const i1 = Math.min(NB - 1, Math.floor((Math.max(ax, ex) + pad - bx0) / BUCKET))
    const j0 = Math.max(0, Math.floor((Math.min(az, ez) - pad - bz0) / BUCKET))
    const j1 = Math.min(NB - 1, Math.floor((Math.max(az, ez) + pad - bz0) / BUCKET))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) lists[j * NB + i].push(q)
  })
  let items = 0
  for (let b = 0; b < lists.length; b++) {
    t.bucketStart[b] = items
    items += lists[b].length
  }
  t.bucketStart[lists.length] = items
  t.bucketItems = new Int32Array(items)
  let at = 0
  for (const list of lists) for (const q of list) t.bucketItems[at++] = q
  return t
}

// --- queries ---------------------------------------------------------------------------------------

/**
 * Values of one creek segment, from point `a` to the next point downstream `b`, each read from the tile that owns it.
 * Layout (16 numbers): `[ax, az, atx, atz, aSurface, aWidth, aDepth, aArea, bx, bz, btx, btz, bSurface, bWidth, bDepth,
 * bArea]`. A creek that ends in a pit ends at `a` (b = a).
 */
export const SEGMENT_STRIDE = 16

function segment(world: World, tile: CreekTile, q: number, out: Float64Array, o = 0): void {
  const { cs, cells: N } = cacheOf(world).l
  out[o] = tile.px[q]
  out[o + 1] = tile.pz[q]
  out[o + 2] = tile.tx[q]
  out[o + 3] = tile.tz[q]
  out[o + 4] = tile.surface[q]
  out[o + 5] = tile.width[q]
  out[o + 6] = tile.depth[q]
  out[o + 7] = tile.area[q]
  for (let k = 0; k < 8; k++) out[o + 8 + k] = out[o + k]
  const end = tile.end[q]
  if (end === CreekEnd.Sink) return
  const cell = tile.cell[q]
  const gx = tile.x * N + (cell % N) + DC[tile.dir[q]]
  const gz = tile.z * N + Math.floor(cell / N) + DR[tile.dir[q]]
  if (end === CreekEnd.Water) {
    out[o + 8] = gx * cs
    out[o + 9] = gz * cs
    out[o + 12] = Math.min(tile.surface[q], tile.joins[q])
    return
  }
  const ox = Math.floor(gx / N)
  const oz = Math.floor(gz / N)
  const owner = ox === tile.x && oz === tile.z ? tile : creekTile(world, ox, oz)
  const r = owner.index[(gz - oz * N) * N + (gx - ox * N)]
  if (r < 0) {
    // The owner does not continue this creek (its context differs): end at the lattice point, level.
    out[o + 8] = gx * cs
    out[o + 9] = gz * cs
    return
  }
  out[o + 8] = owner.px[r]
  out[o + 9] = owner.pz[r]
  out[o + 10] = owner.tx[r]
  out[o + 11] = owner.tz[r]
  out[o + 12] = Math.min(tile.surface[q], owner.surface[r])
  out[o + 13] = owner.width[r]
  out[o + 14] = owner.depth[r]
  out[o + 15] = owner.area[r]
}

/**
 * Every creek segment starting in tile (`x`, `z`), {@link SEGMENT_STRIDE} numbers each (see the layout there). For
 * drawing creeks; builds the tile (and the neighbours its creeks run into) on this thread if needed.
 */
export function creekSegments(world: World, x: number, z: number): Float64Array {
  const tile = creekTile(world, x, z)
  const out = new Float64Array(tile.count * SEGMENT_STRIDE)
  for (let q = 0; q < tile.count; q++) segment(world, tile, q, out, q * SEGMENT_STRIDE)
  return out
}

const seg = new Float64Array(SEGMENT_STRIDE)
const best = new Float64Array(SEGMENT_STRIDE)

/**
 * The nearest creek to local (x, z) (the flat world, or the world's `origin` frame on a planet): its distance, size,
 * bed, water surface, catchment and flow direction. `distance` is `Infinity` where no creek's riparian strip reaches,
 * or when creeks are off. Builds the creek tiles it needs on this thread if no one has built them yet.
 */
export function creekAt(world: World, x: number, z: number, out: CreekSample = createCreekSample()): CreekSample {
  out.distance = Infinity
  out.width = 0
  out.depth = 0
  out.bed = NaN
  out.surface = NaN
  out.area = 0
  out.flowX = 0
  out.flowZ = 0
  out.slope = 0
  out.riparian = 0
  const o = world.options.creeks
  if (!o.enabled) return out
  const { cs, cells: N, margin, buckets: NB, reach } = cacheOf(world).l
  const size = N * cs
  let nearest = reach
  let t = 0
  for (let tz = Math.floor((z - margin) / size); tz <= Math.floor((z + margin) / size); tz++)
    for (let tx = Math.floor((x - margin) / size); tx <= Math.floor((x + margin) / size); tx++) {
      const bi = Math.floor((x - (tx * size - margin)) / BUCKET)
      const bj = Math.floor((z - (tz * size - margin)) / BUCKET)
      if (bi < 0 || bj < 0 || bi >= NB || bj >= NB) continue
      const tile = creekTile(world, tx, tz)
      const b = bj * NB + bi
      for (let m = tile.bucketStart[b]; m < tile.bucketStart[b + 1]; m++) {
        const q = tile.bucketItems[m]
        // Cheap reject before resolving the segment's far end.
        if (Math.abs(tile.px[q] - x) > nearest + 3 * cs || Math.abs(tile.pz[q] - z) > nearest + 3 * cs) continue
        segment(world, tile, q, seg)
        const abx = seg[8] - seg[0]
        const abz = seg[9] - seg[1]
        const len2 = abx * abx + abz * abz
        const u = len2 > 0 ? clamp(((x - seg[0]) * abx + (z - seg[1]) * abz) / len2, 0, 1) : 0
        const d = Math.hypot(x - seg[0] - abx * u, z - seg[1] - abz * u)
        if (d >= nearest) continue
        nearest = d
        t = u
        best.set(seg)
      }
    }
  if (nearest >= reach) return out
  const mix = (k: number) => best[k] + (best[k + 8] - best[k]) * t
  out.distance = nearest
  out.width = mix(5)
  out.depth = mix(6)
  out.surface = mix(4)
  out.bed = out.surface - clamp(o.fill, 0, 1) * out.depth
  out.area = mix(7)
  const fx = best[8] - best[0]
  const fz = best[9] - best[1]
  const len = Math.hypot(fx, fz)
  if (len > 0) {
    out.flowX = fx / len
    out.flowZ = fz / len
    out.slope = Math.max(0, (best[4] - best[12]) / len)
  } else {
    const tl = Math.hypot(best[2], best[3]) || 1
    out.flowX = best[2] / tl
    out.flowZ = best[3] / tl
  }
  const [narrow, wide] = o.riparian
  const span = Math.log(Math.max(1.0001, o.maxArea / o.sourceArea))
  out.riparian = (narrow + (wide - narrow) * clamp(Math.log(out.area / o.sourceArea) / span, 0, 1)) / 2
  if (nearest >= Math.max(out.riparian, gullyReach(out.width, out.depth, o))) Object.assign(out, NONE)
  return out
}

const NONE = createCreekSample()

/** How far from a creek's centreline its gully walls can cut: up to where the deepest allowed cut meets the ground. */
function gullyReach(width: number, depth: number, o: CreekOptions): number {
  return width / 2 + (depth + o.maxBreach + 1) / Math.max(0.05, o.bankSlope)
}

/** What {@link carveCreek} did to one sample. */
export interface CreekCarve {
  /** Ground height after the cut. */
  height: number
  /** Creek water surface here, or NaN outside the channel. */
  surface: number
  /** 0…1 wet ground: 1 in the channel, fading out over its banks. */
  wet: number
}

const carve: CreekCarve = { height: 0, surface: NaN, wet: 0 }
const near = createCreekSample()
const local: [number, number] = [0, 0]

/**
 * Cuts the creek channel at a base-surface point (planet-centred on a planet) into raw elevation `h`, for
 * `World.sampleAt`. Band limited: channels narrower than three vertex `spacing`s are widened and made shallower (about
 * the same cross-section), but always kept deep enough to hold their water surface, which never moves: water drawn at
 * {@link CreekSample.surface} sits in the channel at every level of detail. Returns null where no channel reaches.
 */
export function carveCreek(
  world: World,
  px: number,
  py: number,
  pz: number,
  h: number,
  spacing: number
): CreekCarve | null {
  const o = world.options.creeks
  if (building || !o.enabled || spacing > 4 * o.maxWidth || !creekLocal(world, px, py, pz, local)) return null
  const c = creekAt(world, local[0], local[1], near)
  if (c.distance === Infinity) return null
  const w = Math.max(c.width, 3 * spacing)
  const bank = c.bed + c.depth
  // Shallower as it widens, but never above its water surface (plus a little, so the water shows).
  const depth = Math.min(c.depth, Math.max((c.depth * c.width) / w, bank - c.surface + 0.15 * c.depth))
  const bed = bank - depth
  const half = w / 2
  const d = c.distance
  const slope = Math.max(0.05, o.bankSlope)
  // Gully walls rise from the banks into higher ground, up to where the deepest allowed cut meets the terrain.
  const reach = gullyReach(w, depth, o)
  if (d >= reach) return null
  let cut = d < half ? bed + depth * smoothstep(0, half, d) : bank + (d - half) * slope
  cut = Math.min(h, cut)
  // Inside the channel the floor also fills dips below the bed (the water sits on it), fading out by the banks.
  const fillIn = Math.max(0, bed - h) * (1 - smoothstep(half * 0.5, half, d))
  carve.height = h + (cut - h) * smoothstep(reach, reach * 0.7, d) + fillIn
  carve.surface = d < half ? c.surface : NaN
  // Widened channels are less wet (about the same wet area across the creek at every level of detail).
  carve.wet = smoothstep(half + 1.5, half, d) * Math.min(1, (c.width + 3) / (w + 3))
  return carve
}

/**
 * Creek coordinates (local x, z, as {@link creekAt} takes them) of a point (planet-centred on a planet; any height),
 * into `out`. On a planet they are the world's main frame projected from the centre, within 60° of `origin`: false
 * beyond. The way back is `world.frame.basePoint(x, z)`, scaled to the radius plus a height.
 */
export function creekLocal(world: World, px: number, py: number, pz: number, out: [number, number]): boolean {
  if (world.options.surface !== 'sphere') {
    out[0] = px
    out[1] = pz
    return true
  }
  const f = world.frame
  const up = px * f.up[0] + py * f.up[1] + pz * f.up[2]
  if (up < FRAME_REACH * Math.hypot(px, py, pz)) return false
  const R = world.options.radius
  out[0] = (R * (px * f.east[0] + py * f.east[1] + pz * f.east[2])) / up
  out[1] = (-R * (px * f.north[0] + py * f.north[1] + pz * f.north[2])) / up
  return true
}

// --- worker pool -----------------------------------------------------------------------------------

/** Request of {@link CREEK_JOB}: one creek tile of the world shared under `world` (see `SharedWorld`). */
export interface CreekJob {
  world: string
  x: number
  z: number
}

/** Builds one creek tile in a worker ({@link buildCreekTile}); its arrays come back transferred. */
export const CREEK_JOB = jobKind<CreekJob, CreekTile>('biomes.creek')

/** The buffers of a tile, for a transfer list. */
export function creekTileBuffers(t: CreekTile): ArrayBuffer[] {
  return [
    t.index,
    t.cell,
    t.px,
    t.pz,
    t.tx,
    t.tz,
    t.surface,
    t.width,
    t.depth,
    t.area,
    t.dir,
    t.end,
    t.joins,
    t.bucketStart,
    t.bucketItems
  ].map((a) => a.buffer as ArrayBuffer)
}

/** Options for {@link CreekTiles}. */
export interface CreekTilesOptions {
  /** The world whose creeks to build. */
  world: World
  /** The page's shared worker pool, whose workers serve `threejs-biomes/worker`. Without one, tiles build in place. */
  pool?: WorldWorkers
}

let creekShares = 0

/**
 * Builds a world's creek tiles ahead on the shared worker pool and adds them to the world's cache on this thread, so
 * `creekAt`, `sampleAt` and the cover field read them instead of routing here. Results are the same either way; this
 * only moves the work off the main thread.
 *
 * @example
 * ```ts
 * const creeks = new CreekTiles({ world, pool })
 * await creeks.request(camera.position.x, camera.position.z, 1500)
 * ```
 */
export class CreekTiles {
  /** The world whose creeks it builds. */
  readonly world: World
  private readonly pool: WorldWorkers | null
  private readonly shareKey = `biomes.creeks#${++creekShares}`
  private waiting = new Map<number, Promise<void>>()
  private gen = 0
  private unsubscribe: () => void

  constructor({ world, pool }: CreekTilesOptions) {
    this.world = world
    this.pool = pool?.size ? pool : null
    this.share()
    this.unsubscribe = world.onChange(() => {
      for (const k of this.waiting.keys()) this.pool?.cancel(this.jobKey(k))
      this.waiting.clear()
      this.gen++
      this.share()
    })
  }

  /** Tile width, metres. */
  get tileSize(): number {
    const { cs, cells } = layout(this.world.options.creeks)
    return cs * cells
  }

  /**
   * Builds every creek tile within `radius` of local (x, z), nearest first, and cancels waiting ones farther than
   * `radius` plus a tile. Resolves once all of them are in the world's cache. Does nothing while creeks are off.
   */
  request(x: number, z: number, radius: number): Promise<void> {
    const world = this.world
    if (!world.options.creeks.enabled) return Promise.resolve()
    const ts = this.tileSize
    for (const k of [...this.waiting.keys()]) {
      const tx = Math.floor(k / 65536) - 32768
      const tz = (k % 65536) - 32768
      if (tileDistance(tx, tz, ts, x, z) <= radius + ts) continue
      this.waiting.delete(k)
      this.pool?.cancel(this.jobKey(k))
    }
    const jobs: Promise<void>[] = []
    for (let tz = Math.floor((z - radius) / ts); tz <= Math.floor((z + radius) / ts); tz++)
      for (let tx = Math.floor((x - radius) / ts); tx <= Math.floor((x + radius) / ts); tx++) {
        const d = tileDistance(tx, tz, ts, x, z)
        if (d > radius || hasCreekTile(world, tx, tz)) continue
        if (!this.pool) {
          creekTile(world, tx, tz)
          continue
        }
        const k = key(tx, tz)
        let job = this.waiting.get(k)
        if (!job) {
          const gen = this.gen
          job = this.pool
            .run(CREEK_JOB, { world: this.shareKey, x: tx, z: tz }, { key: this.jobKey(k), priority: d })
            .then(
              (tile) => {
                if (this.waiting.get(k) === job) this.waiting.delete(k)
                if (gen === this.gen) addCreekTile(world, tile)
              },
              (err) => {
                if (this.waiting.get(k) === job) this.waiting.delete(k)
                if (!isJobCancelled(err)) throw err
              }
            )
          this.waiting.set(k, job)
        }
        jobs.push(job)
      }
    return Promise.all(jobs).then(() => {})
  }

  /** Cancels waiting jobs and stops following the world (built tiles stay in its cache). */
  dispose(): void {
    this.unsubscribe()
    for (const k of this.waiting.keys()) this.pool?.cancel(this.jobKey(k))
    this.waiting.clear()
    this.gen++
    this.pool?.share(this.shareKey, undefined)
  }

  private share() {
    this.pool?.share(this.shareKey, { options: this.world.options, version: this.world.version })
  }

  private jobKey(k: number): string {
    return `${this.shareKey}@${this.gen}:${k}`
  }
}

function tileDistance(tx: number, tz: number, ts: number, x: number, z: number): number {
  return Math.hypot(Math.max(tx * ts - x, 0, x - (tx + 1) * ts), Math.max(tz * ts - z, 0, z - (tz + 1) * ts))
}
