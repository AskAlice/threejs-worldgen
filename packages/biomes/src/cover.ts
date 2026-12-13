/**
 * The cover field: how much of the ground is under tree crowns, as one seeded function of position
 * ({@link coverAt}, also `world.coverAt(x, z)`), baked into world-anchored lattices on the shared worker pool
 * ({@link COVER_JOB}, {@link CoverLattice}) so every system that places or shades trees reads the same numbers.
 *
 * Each biome has a cover target (`BiomeDef.cover`, e.g. 85% deciduous forest, 15% grassland). A stand-scale noise,
 * mapped to a uniform 0…1 rank, is forest wherever its rank is below the local target, so on average each biome
 * gets its target. Terrain moves forest around without changing that average much: wetter ground, shaded
 * pole-facing slopes and (in open biomes) steep hangers raise the local target, drier and sun-facing ground lowers
 * it. Cliffs, water and the treeline (krummholz band) take cover away.
 *
 * @module
 */
import { createCreekSample, creekAt, type CreekSample } from './creeks.ts'
import { cellular, clamp, fbm, seedOf, smoothstep, warp, type CellSample, type Vec3 } from './noise.ts'
import { createSample, PLANE_Y, type World, type WorldSample } from './world.ts'
import { isJobCancelled, jobKind, type WorldWorkers } from './world-workers.ts'

/** Cover field settings (`world.options.cover`). Every term can be turned off with 0. */
export interface CoverOptions {
  /** Scales every biome's cover target (`BiomeDef.cover`); 1 = the table's targets. */
  amount: number
  /** Size of the largest forest patches and clearings, metres (the stand noise's longest wavelength). */
  patchScale: number
  /** Typical stand width, metres: forest is split into stands of one character about this wide. */
  standSize: number
  /** Width of natural edges as a share of the cover rank (0 = hard edges; 0.1 = wide, graded edges). */
  edge: number
  /** Cover gained per unit of moisture above the biome's own climate (lost below it), scaled up in dry biomes. */
  moisture: number
  /** Cover gained on fully shaded, pole-facing slopes (lost on sun-facing ones), halved in closed forest. */
  aspect: number
  /** Cover gained on steep hillsides in open biomes (hangers, too steep to farm). */
  hangers: number
  /** Slope (rise/run) where hangers start; they are fully wooded at twice this. */
  hangerSlope: number
  /** Slope (rise/run) of bare cliffs; cover fades out over the 20% below it. */
  cliffSlope: number
  /** Height of the krummholz band below the treeline, metres: cover fades to 0 across it. */
  krummholz: number
  /**
   * Cover gained along creeks' riparian strips (with `creeks.enabled`), scaled by how open the biome is: gallery
   * forest through grassland and dry country. The channel itself is bare.
   */
  riparian: number
}

/** Default {@link CoverOptions}. */
export const DEFAULT_COVER: CoverOptions = {
  amount: 1,
  patchScale: 1500,
  standSize: 250,
  edge: 0.06,
  moisture: 0.8,
  aspect: 0.2,
  hangers: 0.3,
  hangerSlope: 0.4,
  cliffSlope: 1,
  krummholz: 150,
  riparian: 0.7
}

/** Everything {@link coverAt} knows about one point. Reuse one object across calls (pass it as `out`). */
export interface CoverSample {
  /** Canopy cover 0…1: the share of the ground under tree crowns here. */
  cover: number
  /** The biomes' blended cover target here (0…1), before terrain moves forest around. */
  target: number
  /** Moisture 0…1 (as in `WorldSample.moisture`). */
  moisture: number
  /** −1 sun-facing … 1 shaded, pole-facing slope, scaled by steepness (0 on flat ground). */
  aspect: number
  /** Slope, rise/run, measured over 16 m. */
  slope: number
  /** Id of the stand this point belongs to (an unsigned 32-bit integer; one stand ≈ `standSize` across). */
  stand: number
  /** 1 below the treeline's krummholz band, falling to 0 at the treeline. */
  treeline: number
  /** 0…1 riparian strip: 1 at a creek, falling to 0 at the edge of its strip (0 while creeks are off). */
  riparian: number
}

/** Creates an empty {@link CoverSample}. */
export function createCoverSample(): CoverSample {
  return { cover: 0, target: 0, moisture: 0, aspect: 0, slope: 0, stand: 0, treeline: 1, riparian: 0 }
}

/** Half the baseline of the slope's central differences, metres. */
const SLOPE_STEP = 8
/** Noise detail finer than this is skipped (it is below the slope baseline). */
const MIN_WAVELENGTH = 2 * SLOPE_STEP
const PATCH_OCTAVES = 5
/** Standard deviation of 5-octave fBm (lacunarity 2, gain 0.5); maps the stand noise to a uniform rank. */
const PATCH_SIGMA = 0.1414

// One scratch set per thread; coverAt is not re-entrant.
let scratch: { s: WorldSample; n: WorldSample; p: Vec3; q: Vec3; cell: CellSample; creek: CreekSample } | undefined

/**
 * Canopy cover and its inputs at local (x, z) (the flat world, or the world's `origin` frame on a planet). A pure
 * function of the world's settings: the same on every worker and every call.
 * @param level Lattice level asking (see {@link coverSpacing}). Creeks are routed on level 0 only for now, so the
 *   riparian term is left out above it.
 */
export function coverAt(
  world: World,
  x: number,
  z: number,
  out: CoverSample = createCoverSample(),
  level = 0
): CoverSample {
  scratch ??= {
    s: createSample(32),
    n: createSample(32),
    p: [0, 0, 0],
    q: [0, 0, 0],
    cell: { distance: 0, point: [0, 0, 0], random: 0 },
    creek: createCreekSample()
  }
  const { s, n, p, q, cell, creek } = scratch
  const o = world.options
  const c = o.cover
  const sphere = o.surface === 'sphere'
  const seed = seedOf(o.seed)

  rawSample(world, x, z, s, p)
  const h = s.elevation
  // Slope from raw elevation (above the base surface): on a planet the frame's curvature drop is not slope.
  const dx = (rawSample(world, x + SLOPE_STEP, z, n).elevation - rawSample(world, x - SLOPE_STEP, z, n).elevation) / 16
  const dz = (rawSample(world, x, z + SLOPE_STEP, n).elevation - rawSample(world, x, z - SLOPE_STEP, n).elevation) / 16
  const slope = Math.hypot(dx, dz)
  // The slope faces down its gradient; local −z is north. Pole-facing is north on a flat world and in the north.
  const pole = sphere && p[1] < 0 ? -1 : 1
  const aspect = slope > 0 ? ((pole * dz) / slope) * smoothstep(0.05, 0.35, slope) : 0

  // Moisture counts against the climate biomes' own moisture (override biomes such as coast or peaks have none).
  let target = 0
  let climate = 0
  let wetter = 0
  for (let i = 0; i < s.count; i++) {
    const b = o.biomes[s.biomes[i]]
    target += s.weights[i] * (b.cover ?? 0)
    if (b.placement !== 'climate') continue
    climate += s.weights[i]
    wetter += s.weights[i] * (s.moisture - b.moisture)
  }
  target = clamp(target * c.amount, 0, 1)
  if (climate > 0) wetter /= climate

  // Terrain moves the target around. Moisture and aspect are symmetric, scaled by 4T(1 − T) so they move clearings
  // and woodlots without pushing the local target past 0 or 1 (which would change the biome's average); hangers
  // and riparian strips only add, in open biomes (riparian strips also where nothing else grows: gallery forest).
  const open = 1 - target
  if (level === 0) creekAt(world, x, z, creek)
  else creek.distance = Infinity
  const riparian = creek.distance < Infinity ? smoothstep(creek.riparian, 0.4 * creek.riparian, creek.distance) : 0
  const local =
    target +
    4 * target * open * (c.moisture * wetter * (0.5 + open) + c.aspect * aspect * (1 - target / 2)) +
    c.hangers * smoothstep(0.02, 0.1, target) * smoothstep(c.hangerSlope, 2 * c.hangerSlope, slope) * open * open +
    c.riparian * riparian * open

  // Uniform rank of the stand noise (Gaussian CDF of the fBm): forest where it is below the local target.
  const nx = sphere ? p[0] : x
  const ny = sphere ? p[1] : PLANE_Y
  const nz = sphere ? p[2] : z
  const noise = fbm(seed + 40, nx, ny, nz, {
    frequency: 1 / c.patchScale,
    octaves: PATCH_OCTAVES,
    lacunarity: 2,
    gain: 0.5
  })
  const rank = 0.5 * (1 + erf(noise / PATCH_SIGMA / Math.SQRT2))
  const edge = Math.max(1e-4, c.edge)
  // The edge is symmetric, so a biome still averages its target; the last factor keeps target-0 land bare.
  let cover = smoothstep(-edge, edge, local - rank) * smoothstep(0, edge, local)

  // Treeline: metres below the altitude where it is `treelineTemperature`, on high ground only (as the alpine biome;
  // cold lowlands are taiga or tundra, whose targets already say how much grows there).
  const r = o.rules
  const lapse = Math.max(1e-3, o.climate.lapseRate)
  const below = ((s.temperature - r.treelineTemperature) / lapse) * 1000
  const high = smoothstep(r.alpineMinHeight * 0.7, r.alpineMinHeight, h - o.seaLevel)
  const treeline = 1 - high * (1 - (c.krummholz > 0 ? smoothstep(0, c.krummholz, below) : below > 0 ? 1 : 0))
  cover *= treeline * smoothstep(c.cliffSlope, 0.8 * c.cliffSlope, slope) * (1 - s.river)
  if (s.waterLevel > h || creek.distance < creek.width / 2 + 1) cover = 0

  // Stands: warped cells, so their borders are irregular.
  const size = Math.max(1, c.standSize)
  warp(seed + 41, nx, ny, nz, 1 / (size * 2), size * 0.35, q)
  cellular(seed + 42, q[0] / size, q[1] / size, q[2] / size, 1, cell)
  const stand = Math.floor(cell.random * 4294967296)

  out.cover = cover
  out.target = target
  out.moisture = s.moisture
  out.aspect = aspect
  out.slope = slope
  out.stand = stand
  out.treeline = treeline
  out.riparian = riparian
  return out
}

// World sample at local (x, z) with raw elevation (above the base surface, no frame curvature); `point` gets the
// base-surface point on a planet.
function rawSample(world: World, x: number, z: number, out: WorldSample, point?: Vec3) {
  if (world.options.surface !== 'sphere') return world.sampleAt(x, 0, z, out, MIN_WAVELENGTH)
  const b = world.frame.basePoint(x, z, point)
  return world.sampleAt(b[0], b[1], b[2], out, MIN_WAVELENGTH)
}

// Abramowitz & Stegun 7.1.26 (|error| < 1.5e-7).
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * ax)
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax)
  return sign * y
}

// --- lattices ---------------------------------------------------------------------------------

/** Cells per side of a cover lattice tile; a tile holds `(COVER_CELLS + 1)²` values, edges shared with neighbours. */
export const COVER_CELLS = 64

/** Lattice spacing of a level, metres: level 0 (L0) is 16 m, level 1 (L1) 32 m. */
export function coverSpacing(level: number): number {
  return 16 * 2 ** level
}

/**
 * Cover at every lattice point of tile (`tx`, `tz`) of `level`: `(COVER_CELLS + 1)²` values, row by row (z rows of x),
 * at local `((tx·COVER_CELLS + i)·spacing, (tz·COVER_CELLS + j)·spacing)`. Neighbouring tiles share their edge points.
 */
export function buildCoverTile(world: World, level: number, tx: number, tz: number): Float32Array {
  const n = COVER_CELLS + 1
  const step = coverSpacing(level)
  const out = new Float32Array(n * n)
  const c = createCoverSample()
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      out[j * n + i] = coverAt(world, (tx * COVER_CELLS + i) * step, (tz * COVER_CELLS + j) * step, c, level).cover
  return out
}

/** Request of {@link COVER_JOB}: one lattice tile of the world shared under `world` (see `SharedWorld`). */
export interface CoverJob {
  world: string
  level: number
  x: number
  z: number
}

/** Builds one cover lattice tile in a worker ({@link buildCoverTile}); the values come back transferred. */
export const COVER_JOB = jobKind<CoverJob, Float32Array>('biomes.cover')

/** Options for {@link CoverLattice}. */
export interface CoverLatticeOptions {
  /** The world to read cover from. */
  world: World
  /** The page's shared worker pool, whose workers serve `threejs-biomes/worker`. Without one, tiles build in place. */
  pool?: WorldWorkers
  /** 0 = 16 m lattice in 1 km tiles (default), 1 = 32 m lattice in 2 km tiles. */
  level?: number
}

let lattices = 0

/**
 * A main-thread cache of cover lattice tiles built on the worker pool. Ask for the tiles around the camera with
 * {@link CoverLattice.request} and read cover with {@link CoverLattice.at} (bilinear between lattice points), or with
 * {@link CoverLattice.sample}, which gives the same values before the tiles arrive.
 *
 * @example
 * ```ts
 * const cover = new CoverLattice({ world, pool })
 * await cover.request(camera.position.x, camera.position.z, 600)
 * const c = cover.sample(x, z) // computed here where no tile is built yet; cover.at(x, z) gives NaN there
 * ```
 */
export class CoverLattice {
  /** Lattice level (0 = 16 m, 1 = 32 m). */
  readonly level: number
  /** Lattice spacing, metres. */
  readonly spacing: number
  /** Tile width, metres. */
  readonly tileSize: number
  private readonly world: World
  private readonly pool: WorldWorkers | null
  private readonly shareKey = `biomes.cover#${++lattices}`
  private tiles = new Map<string, Float32Array>()
  private waiting = new Map<string, Promise<void>>()
  private points = new Map<string, number>()
  private readonly scratch = createCoverSample()
  private gen = 0
  private unsubscribe: () => void

  constructor({ world, pool, level = 0 }: CoverLatticeOptions) {
    this.world = world
    this.pool = pool?.size ? pool : null
    this.level = level
    this.spacing = coverSpacing(level)
    this.tileSize = COVER_CELLS * this.spacing
    this.share()
    // ponytail: any world change drops every tile; rebuild only `region` once edits are frequent.
    this.unsubscribe = world.onChange(() => {
      for (const key of this.waiting.keys()) this.pool?.cancel(this.jobKey(key))
      this.waiting.clear()
      this.tiles.clear()
      this.points.clear()
      this.gen++
      this.share()
    })
  }

  /** Built tiles in the cache. */
  get size(): number {
    return this.tiles.size
  }

  /**
   * Builds every tile within `radius` of local (x, z), nearest first, and drops tiles (built or waiting) farther than
   * `radius` plus one tile. Resolves once all of them are built.
   */
  request(x: number, z: number, radius: number): Promise<void> {
    const ts = this.tileSize
    const keep = radius + ts
    for (const key of [...this.tiles.keys(), ...this.waiting.keys()]) {
      const [tx, tz] = key.split(',').map(Number)
      if (tileDistance(tx, tz, ts, x, z) <= keep) continue
      this.tiles.delete(key)
      if (this.waiting.delete(key)) this.pool?.cancel(this.jobKey(key))
    }
    const jobs: Promise<void>[] = []
    for (let tz = Math.floor((z - radius) / ts); tz <= Math.floor((z + radius) / ts); tz++)
      for (let tx = Math.floor((x - radius) / ts); tx <= Math.floor((x + radius) / ts); tx++) {
        const key = `${tx},${tz}`
        const d = tileDistance(tx, tz, ts, x, z)
        if (d > radius || this.tiles.has(key)) continue
        if (!this.pool) {
          this.tiles.set(key, buildCoverTile(this.world, this.level, tx, tz))
          continue
        }
        let job = this.waiting.get(key)
        if (!job) {
          const gen = this.gen
          job = this.pool
            .run(
              COVER_JOB,
              { world: this.shareKey, level: this.level, x: tx, z: tz },
              { key: this.jobKey(key), priority: d }
            )
            .then(
              (values) => {
                if (gen !== this.gen || this.waiting.get(key) !== job) return
                this.waiting.delete(key)
                this.tiles.set(key, values)
              },
              (err) => {
                if (this.waiting.get(key) === job) this.waiting.delete(key)
                if (!isJobCancelled(err)) throw err
              }
            )
          this.waiting.set(key, job)
        }
        jobs.push(job)
      }
    return Promise.all(jobs).then(() => {})
  }

  /** Cover at local (x, z), bilinear between lattice points; NaN where its tile is not built yet. */
  at(x: number, z: number): number {
    return this.read(x, z, false)
  }

  /**
   * {@link CoverLattice.at}, and where its tile is not built yet the same value computed on this thread from `coverAt`
   * at the four lattice points around (x, z), so a read never depends on when a tile arrives.
   */
  sample(x: number, z: number): number {
    return this.read(x, z, true)
  }

  private read(x: number, z: number, compute: boolean): number {
    const ts = this.tileSize
    const tx = Math.floor(x / ts)
    const tz = Math.floor(z / ts)
    const tile = this.tiles.get(`${tx},${tz}`)
    if (!tile && !compute) return NaN
    const n = COVER_CELLS + 1
    const fx = Math.min(COVER_CELLS, (x - tx * ts) / this.spacing)
    const fz = Math.min(COVER_CELLS, (z - tz * ts) / this.spacing)
    const i = Math.min(COVER_CELLS - 1, Math.floor(fx))
    const j = Math.min(COVER_CELLS - 1, Math.floor(fz))
    const u = fx - i
    const v = fz - j
    let a: number
    let b: number
    let c: number
    let d: number
    if (tile) {
      const k = j * n + i
      a = tile[k]
      b = tile[k + 1]
      c = tile[k + n]
      d = tile[k + n + 1]
    } else {
      const gx = tx * COVER_CELLS + i
      const gz = tz * COVER_CELLS + j
      a = this.point(gx, gz)
      b = this.point(gx + 1, gz)
      c = this.point(gx, gz + 1)
      d = this.point(gx + 1, gz + 1)
    }
    const top = a + (b - a) * u
    const bottom = c + (d - c) * u
    return top + (bottom - top) * v
  }

  /** Lattice point (gx, gz) as a tile would hold it (float32), memoised. */
  private point(gx: number, gz: number): number {
    const key = `${gx},${gz}`
    let value = this.points.get(key)
    if (value === undefined) {
      // ponytail: whole-memo reset when full; an LRU if misses ever thrash it.
      if (this.points.size >= 65536) this.points.clear()
      value = Math.fround(coverAt(this.world, gx * this.spacing, gz * this.spacing, this.scratch, this.level).cover)
      this.points.set(key, value)
    }
    return value
  }

  /** Drops every tile and waiting job and stops following the world. */
  dispose(): void {
    this.unsubscribe()
    for (const key of this.waiting.keys()) this.pool?.cancel(this.jobKey(key))
    this.waiting.clear()
    this.tiles.clear()
    this.gen++
    this.pool?.share(this.shareKey, undefined)
  }

  private share() {
    this.pool?.share(this.shareKey, { options: this.world.options, version: this.world.version })
  }

  private jobKey(tile: string): string {
    return `${this.shareKey}@${this.gen}:${this.level}:${tile}`
  }
}

function tileDistance(tx: number, tz: number, ts: number, x: number, z: number): number {
  return Math.hypot(Math.max(tx * ts - x, 0, x - (tx + 1) * ts), Math.max(tz * ts - z, 0, z - (tz + 1) * ts))
}
