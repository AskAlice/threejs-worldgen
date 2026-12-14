import {
  Box3,
  BufferGeometry as BufferGeometryClass,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Camera,
  type Material,
  type Object3D,
  type Texture
} from 'three/webgpu'
import { createHeightSampler, subscribeScene, type HeightFn, type Terrain } from 'threejs-heightfield'
import {
  resolveDensities,
  resolveRule,
  SCATTER_TILE_JOB,
  type ScatterPool,
  type ScatterRules,
  type ScatterTileJob
} from './jobs.ts'
import { selectLod } from './lod.ts'
import {
  buildTileHeights,
  DEFAULT_PLACEMENT,
  groupSeed,
  INSTANCE_STRIDE,
  type PlacementRules,
  type RuleSpec,
  type TileHeights,
  tilePlacer
} from './placement.ts'

/**
 * One level of detail of a {@link ScatterLayer}: what to draw up to a distance.
 *
 * Mesh levels are drawn as `InstancedMesh`es whose geometry also carries a per-instance `scatterParams` attribute
 * (x = yaw, y = brightness tint, z = random 0..1, w = 0); read it in your material with `scatterParamsNode()` for
 * per-instance variation.
 */
export interface ScatterLOD {
  /** Instances closer to the camera than this (metres) and beyond the previous level's distance use this level. */
  distance: number
  /** Geometry of one instance, in its local space with the ground at y = 0. */
  geometry: BufferGeometry
  /** Its material, or one per geometry group (e.g. bark + leaves). */
  material: Material | Material[]
  /** Overrides the layer's `castShadow` for this level (e.g. `false` for far levels). */
  castShadow?: boolean
  /**
   * Width (metres) of a dithered crossfade into the next level (the impostor after the last mesh level), ending at
   * `distance`: over the last `fade` metres both levels draw and each instance's pixels move from this level to the
   * next one with its distance. Both levels' materials need `maskNode = scatterFadeMask()` (impostor materials from
   * `bakeImpostor` have it). Default 0 = switch at `distance` (with hysteresis).
   */
  fade?: number
}

/**
 * One kind of scattered object (a tree species variant, a rock type, a shrub…): where it grows ({@link PlacementRules})
 * and how it is drawn at each distance. `lods`, `impostor` and a function `density` are the only non-JSON fields.
 */
export interface ScatterLayer extends PlacementRules {
  /** Mesh levels of detail, nearest first, with ascending `distance`. */
  lods: ScatterLOD[]
  /**
   * Far level drawn after the last mesh level, typically from `bakeImpostor()`. Unlike mesh levels it is not an
   * `InstancedMesh`: its material reads two per-instance attributes, `scatterPosition` (xyz = base position,
   * w = scale) and `scatterParams` (x = yaw, y = brightness tint, z = random 0..1).
   */
  impostor: ScatterLOD | null
  /** Whether instances cast shadows (can be overridden per level). */
  castShadow: boolean
  /** Whether instances receive shadows. */
  receiveShadow: boolean
}

/** A layer as accepted by {@link Scatter.set}: `name` is required, every other field has a default. */
export type ScatterLayerInput = Partial<ScatterLayer> & Pick<ScatterLayer, 'name'>

/** Tangent frame matching `threejs-biomes` `LocalFrame`: x = east, y = up, z = south (`-north`). */
export interface ScatterFrame {
  /** Planet-centred position of the frame origin (metres). */
  origin: readonly number[]
  /** Unit east vector (+X). */
  east: readonly number[]
  /** Unit north vector (-Z). */
  north: readonly number[]
  /** Unit up vector (+Y). */
  up: readonly number[]
}

/** Floating render origin as `[x, y, z]` array or `{ x, y, z }` vector. */
export type ScatterOrigin = readonly number[] | { readonly x: number; readonly y: number; readonly z: number }

/** Every setting of a {@link Scatter}. */
export interface ScatterSettings {
  /** World seed. Same seed + same layers = same placement. */
  seed: number
  /** Edge length of a streaming tile of the finest pyramid level, in metres. */
  tileSize: number
  /**
   * The tile pyramid: level `i` tiles are `tileSize · 4^i` wide (64 m, 256 m, 1 km by default). Each level of detail
   * of a layer streams on the first pyramid level whose reach (metres) covers its end distance, and on the level after
   * the last reach beyond them. Default `[600, 2400]`: near levels in 64 m tiles, far impostors in 256 m tiles to
   * 2.4 km, anything farther in 1 km tiles.
   */
  tileReach: number[]
  /**
   * Cells per side of the height lattice every tile samples once and all of its groups read (16 = 4 m cells on a
   * 64 m tile). Bases on steep or rough ground still take the exact height. 0 = each group samples the terrain itself.
   */
  heightCells: number
  /** Nothing is generated beyond this distance from the camera (each layer also stops at its last LOD distance). */
  maxDistance: number
  /** Milliseconds per frame spent generating tiles, nearest first. */
  buildBudget: number
  /**
   * Of `buildBudget`, the most milliseconds per frame the tiles of the far pyramid levels (above the first) may take.
   * The near tiles keep the rest, so after a camera jump the ground around the camera fills in first and the far
   * tiles cost no more than this while they catch up (one step of one tile a frame at least, so 0 still gets there).
   * Infinity (the default) caps nothing. Tiles built by worker jobs (rule specs) are not capped.
   */
  farBuildBudget: number
  /** Fractional band around LOD distances that an instance must cross before switching level (stops flicker). */
  lodHysteresis: number
  /**
   * How far (metres) the camera moves before levels of detail are re-picked. Only tiles that straddle a level's
   * distance are re-sorted instance by instance; whole tiles inside one level keep their slab ranges.
   */
  refreshDistance: number
  /** Floating render origin subtracted from `frame.origin` (world position at render `(0, 0, 0)`). */
  origin: [number, number, number]
  /** Optional spherical/local tangent frame placing the scatter on a globe or tilted terrain. */
  frame: ScatterFrame | null
  /** The kinds of objects to scatter. */
  layers: ScatterLayer[]
  /** Voxel style of the placement, 0 = off … 1 = bases on voxel column centres and yaws on quarter turns. */
  voxel: number
  /** Voxel edge, metres. */
  voxelSize: number
}

/** Partial settings accepted by {@link Scatter.create}, {@link Scatter.set} and the `<Scatter>` component. */
export type ScatterInput = Partial<Omit<ScatterSettings, 'layers' | 'origin' | 'frame'>> & {
  /** Layers to scatter; replaces the previous list. Missing layer fields take their defaults. */
  layers?: ScatterLayerInput[]
  /** Floating render origin `[x, y, z]` or Vector3-like object. */
  origin?: ScatterOrigin
  /** Optional spherical/local tangent frame (`LocalFrame` compatible). */
  frame?: ScatterFrame | null
}

/** Options for {@link Scatter.create}. */
export interface ScatterOptions extends ScatterInput {
  /** The camera tiles stream around and whose distance picks levels of detail. */
  camera: Camera
  /** If given, the scatter is added to it and updates itself whenever it renders (`scene.onBeforeRender`). */
  scene?: Object3D
  /**
   * Mesh/group to scatter on (baked into a heightfield once), a `(x, z) => y` function, a rule spec
   * (`ScatterRules.height`, needed to build tiles in workers), or omit for flat ground.
   */
  terrain?: Terrain | RuleSpec
  /**
   * Named rules that build density and terrain functions from {@link RuleSpec}s (a layer's `density`, the `terrain`).
   * With rules for everything, tiles can build on worker threads (`pool`).
   */
  rules?: ScatterRules | null
  /** What the rules read on this thread (e.g. the world they sample); share the workers' with `pool.share`. */
  shared?: ReadonlyMap<string, unknown>
  /**
   * Worker pool that builds tiles (`threejs-biomes` `WorldWorkers` whose workers serve `scatterJobs(rules)`). Used
   * when the terrain and every density are numbers or rule specs; otherwise tiles build on this thread.
   */
  pool?: ScatterPool | null
}

/** Live counters of a {@link Scatter}, refreshed on every {@link Scatter.update}. */
export interface ScatterStats {
  /** Tiles currently streamed in. */
  tiles: number
  /** Instances generated in those tiles. */
  instances: number
  /** Instances currently drawn (within some level of detail). */
  visible: number
  /** Pooled meshes drawing something (each is one draw call, plus shadow passes). */
  meshes: number
  /** Bytes of instance data the last update marked for upload: only instances that joined or moved in a slab. */
  uploaded: number
  /** Tile groups outside the view frustum at the last refresh (levels that cast shadows are never culled). */
  culled: number
  /** Tile groups in range still to build after the last update (on this thread or the workers); 0 once all are in. */
  pending: number
}

/** One placed instance, as returned by {@link Scatter.query}. */
export interface ScatterInstance {
  /** Name of the layer it belongs to. */
  layer: string
  /** World X of its base. */
  x: number
  /** World Y of its base (terrain height minus `sink`). */
  y: number
  /** World Z of its base. */
  z: number
  /** Uniform scale. */
  scale: number
  /** Rotation around the up axis, radians. */
  yaw: number
  /** Stable per-instance random number in [0, 1). */
  random: number
}

const DEFAULTS: Omit<ScatterSettings, 'layers' | 'origin' | 'frame'> = {
  seed: 1,
  tileSize: 64,
  maxDistance: 600,
  buildBudget: 4,
  farBuildBudget: Infinity,
  lodHysteresis: 0.1,
  refreshDistance: 1,
  tileReach: [600, 2400],
  heightCells: 16,
  voxel: 0,
  voxelSize: 1
}

function normalizeOrigin(origin?: ScatterOrigin): [number, number, number] {
  if (!origin) return [0, 0, 0]
  if ('x' in origin) return [origin.x, origin.y, origin.z]
  return [origin[0] ?? 0, origin[1] ?? 0, origin[2] ?? 0]
}

function frameKey(frame: ScatterFrame | null): string {
  return frame ? JSON.stringify([frame.origin, frame.east, frame.north, frame.up]) : ''
}

const LAYER_DEFAULTS: Omit<ScatterLayer, 'name'> = {
  ...DEFAULT_PLACEMENT,
  lods: [],
  impostor: null,
  castShadow: true,
  receiveShadow: true
}

/** Fills in defaults for a {@link ScatterLayerInput}. */
export function resolveLayer(input: ScatterLayerInput): ScatterLayer {
  const layer = { ...LAYER_DEFAULTS } as ScatterLayer
  for (const [k, v] of Object.entries(input)) if (v !== undefined) (layer as any)[k] = v
  return layer
}

interface LayerGroup {
  key: string
  /** Indices into `settings.layers`, in priority order. */
  layers: number[]
  /** Per pyramid level: the farthest distance any of the group's levels of detail on that level draws to (0 = none). */
  reach: number[]
  /** Changes whenever placement would change. */
  placementKey: string
}

/** One layer's instances in one tile, and where each sits in the slabs. */
interface TileLayer {
  /** {@link INSTANCE_STRIDE} floats per instance. */
  data: Float32Array
  /** Level of detail per instance (-1 = hidden, `near + BOTH` = in a crossfade band). */
  lod: Int8Array
  /** Slab slot per instance and level parity: `slot[2n + (level & 1)]`, -1 = not in that level's slab. */
  slot: Int32Array
  /** The layer's slab epoch these slots belong to; any other value means the slabs were replaced. */
  epoch: number
  /** Level every instance had at the last refresh, or {@link PER_INSTANCE}. */
  uniform: number
  /** Whether the tile was in view at the last refresh. */
  visible: boolean
}

/** One group's instances in one tile. */
interface TileGroup {
  layers: TileLayer[]
  /** Lowest and highest base, for distance bands and culling. */
  yMin: number
  yMax: number
  /** How far instances reach past their base (crowns overhanging the tile), for culling. */
  radius: number
}

interface Tile {
  /** Pyramid level. */
  level: number
  ix: number
  iz: number
  size: number
  dist: number
  seen: number
  groups: Map<string, TileGroup>
  /** Groups being placed on the main thread a budget at a time ({@link tilePlacer}). */
  placers: Map<string, (deadline: number) => Float32Array[] | null>
  /** Terrain height at the tile's centre (NaN off the terrain). */
  ground: number
  heights: TileHeights | null
  /** Id of the worker job building its pending groups (0 = none). */
  job: number
}

/**
 * A persistent slab of instances of one layer at one level of detail: one buffer per instance attribute, shared by
 * the level's meshes (one per material group). Tiles take slots as they arrive; a leaving instance is replaced by the
 * slab's last one, so the drawn range stays contiguous and only moved slots are uploaded.
 */
interface Pool {
  meshes: (InstancedMesh | Mesh<InstancedBufferGeometry>)[]
  capacity: number
  impostor: boolean
  /** Instances in use: slots `[0, count)`. */
  count: number
  matrix: Float32Array | null
  params: Float32Array
  position: Float32Array | null
  attributes: InstancedBufferAttribute[]
  /** Upload size of one instance, bytes. */
  bytes: number
  /** Owner of each slot and its key in the owner's `slot` array. */
  owners: (TileLayer | null)[]
  ownerKey: Int32Array
  /** Slots written since the last upload. */
  dirty: number[]
}

/**
 * Streams instanced objects (trees, rocks, shrubs…) over terrain in camera-centred, world-anchored tiles.
 *
 * Each tile places every layer with seamless blue noise (see `poissonDisk`), filtered by density, slope, height and
 * clumping noise, so the world is a pure function of `seed` and position: the same tile builds the same instances
 * whatever order or camera path brought it in. Tiles form a pyramid (`tileSize`, ×4, ×16) so far levels of detail
 * stream in bigger tiles. Instances live in one persistent slab per layer and level of detail, so draw calls don't
 * grow with the number of tiles; a tile writes its instances once when it arrives, tiles outside the view frustum
 * leave the slabs of levels that cast no shadows, and only tiles straddling a level's distance are re-sorted per
 * instance as the camera moves.
 *
 * @example
 * ```ts
 * const scatter = Scatter.create({ camera, scene, terrain, layers: [
 *   { name: 'boulder', spacing: 12, lods: [{ distance: 150, geometry, material }], align: 1, scale: [0.6, 1.8] },
 * ] })
 * ```
 */
export class Scatter {
  /** Root of all pooled meshes. Added to `scene` for you when one is passed to {@link Scatter.create}. */
  readonly object = new Group()
  /** Live counters, refreshed on every {@link Scatter.update}. */
  readonly stats: ScatterStats = { tiles: 0, instances: 0, visible: 0, meshes: 0, uploaded: 0, culled: 0, pending: 0 }
  /** Camera the tiles follow. Can be swapped at any time. */
  camera: Camera
  /** Resolved settings. Read-only: change them with {@link Scatter.set} / {@link Scatter.reset}. */
  settings!: ScatterSettings
  /** Terrain height at world (x, z); NaN where there is no terrain. */
  sampleHeight: HeightFn = () => 0

  private input: ScatterInput = {}
  private terrain: Terrain | RuleSpec | undefined
  /** `settings.layers` with density rule specs resolved, as placed on this thread. */
  private placing: ScatterLayer[] = []
  /** The terrain rule tiles are built with in workers, or null when they build on this thread. */
  private jobTerrain: RuleSpec | null = null
  private readonly rules: ScatterRules | null
  private readonly shared: ReadonlyMap<string, unknown>
  private readonly workers: ScatterPool | null
  private jobs = 0
  private readonly uid = ++scatterIds
  private groups: LayerGroup[] = []
  private tiles = new Map<string, Tile>()
  private pools: (Pool | null)[][] = []
  /** Per layer: the epoch its current slabs were made in (see {@link TileLayer.epoch}). */
  private epochs: number[] = []
  private epoch = 0
  /** Per layer: end distance of each level, crossfade widths, pyramid level and shadow casting per level. */
  private dists: number[][] = []
  private fades: number[][] = []
  private levelTiles: number[][] = []
  private shadows: boolean[][] = []
  /** Per layer: how far an instance reaches past its base (geometry bounds × largest scale). */
  private extents: number[] = []
  private renderKeys: string[] = []
  private layoutKey = ''
  private frameKeyStr = ''
  private frame = 0
  private dirty = true
  private settledCamera = new Vector3(NaN, NaN, NaN)
  /** Camera in the scatter's local space, read by crossfading pools' `scatterFadeMask()`. */
  private cameraLocal = new Vector3()
  private lastRefresh = new Vector3(Infinity, 0, 0)
  private lastView = new Matrix4().set(NaN, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
  private lastUpdateMs = -Infinity
  private unhook = () => {}

  /** Creates a scatter and generates every tile in range, so the first frame is complete. */
  static create(options: ScatterOptions): Scatter {
    const scatter = new Scatter(options)
    scatter.update(Infinity)
    return scatter
  }

  /**
   * Time-sliced async alternative to {@link Scatter.create} that builds tiles in ~12 ms slices
   * across event-loop yields up to `warmupMs`, leaving distant tiles to stream smoothly on render.
   */
  static async createAsync(
    options: ScatterOptions & { warmupMs?: number; onProgress?: (fraction: number, detail: string) => void }
  ): Promise<Scatter> {
    const { warmupMs = 900, onProgress, ...scatterOpts } = options
    const scatter = new Scatter(scatterOpts)
    let pending = scatter.stepWarmup(12)
    const total = Math.max(1, pending + scatter.stats.tiles)
    let spent = 12
    const maxWarmupMs = Math.max(12, warmupMs)
    while (pending > 0 && spent < maxWarmupMs) {
      const done = Math.max(0, total - pending)
      onProgress?.(
        Math.min(0.95, Math.max(spent / maxWarmupMs, done / total)),
        `Scattering foliage (${scatter.stats.tiles} tiles)…`
      )
      if (typeof setTimeout === 'function') await new Promise<void>((r) => setTimeout(r, 0))
      const t0 = performance.now()
      pending = scatter.stepWarmup(12)
      spent += Math.max(1, performance.now() - t0)
    }
    onProgress?.(1, 'Foliage ready…')
    return scatter
  }

  /** Prefer {@link Scatter.create}, which also builds all tiles up front. */
  constructor({ camera, scene, terrain, rules = null, shared = new Map(), pool = null, ...input }: ScatterOptions) {
    this.camera = camera
    this.rules = rules
    this.shared = shared
    this.workers = pool
    this.terrain = terrain
    this.sampleHeight = this.heightOf(terrain)
    this.object.name = 'Scatter'
    this.set(input)
    if (scene) {
      scene.add(this.object)
      this.unhook = subscribeScene(scene, (_renderer, _scene, camera) => {
        // Every shadow map renders the scene too. Updating on each would spend the build budget once per pass, so
        // only this camera's render updates, or any render once none has for 100 ms (a page drawing another camera).
        const since = performance.now() - this.lastUpdateMs
        if (since < 4 || (camera !== this.camera && since < 100)) return
        this.update()
      })
    }
  }

  /**
   * Changes settings, merging into what was set before (`layers` is replaced as a whole). Only what changed is
   * redone: placement changes regenerate the affected layer groups, LOD/material changes only rebuild the pools.
   * Density functions are read when a tile is generated; call {@link Scatter.regenerate} after changing what one returns.
   */
  set(input: ScatterInput): this {
    for (const [k, v] of Object.entries(input)) if (v !== undefined) (this.input as any)[k] = v
    return this.apply()
  }

  /** Replaces all settings with `input`; anything not given falls back to its default. `<Scatter>` uses this. */
  reset(input: ScatterInput = {}): this {
    this.input = {}
    return this.set(input)
  }

  /** Swaps the terrain (mesh, height function or rule spec) and regenerates every tile. */
  setTerrain(terrain?: Terrain | RuleSpec): void {
    this.terrain = terrain
    this.sampleHeight = this.heightOf(terrain)
    this.apply()
    this.regenerate()
  }

  private heightOf(terrain?: Terrain | RuleSpec): HeightFn {
    return isRule(terrain) ? resolveRule(this.rules?.height, terrain, this.shared) : createHeightSampler(terrain)
  }

  /**
   * Throws away generated tiles; they are rebuilt (within the build budget) over the next frames. With `around`
   * (local x, z and radius, metres) only the tiles touching that circle go, for a density that changed there.
   */
  regenerate(around?: { x: number; z: number; radius: number }): void {
    this.lastUpdateMs = -Infinity
    this.dirty = true
    if (!around) {
      this.clearTiles()
      return
    }
    const { x, z, radius } = around
    for (const [key, tile] of this.tiles) {
      const x0 = tile.ix * tile.size
      const z0 = tile.iz * tile.size
      const dx = Math.max(x0 - x, 0, x - x0 - tile.size)
      const dz = Math.max(z0 - z, 0, z - z0 - tile.size)
      if (dx * dx + dz * dz >= radius * radius) continue
      for (const group of this.groups) this.dropGroup(tile, group)
      this.cancelJob(tile)
      this.tiles.delete(key)
    }
  }

  /** Moves the floating origin (and optionally updates the tangent frame). Rebuilds tiles only if `frame` changed. */
  setOrigin(origin: ScatterOrigin, frame?: ScatterFrame | null): this {
    const norm = normalizeOrigin(origin)
    const cur = this.settings?.origin
    const sameOrigin =
      cur !== undefined &&
      Math.abs(norm[0] - cur[0]) < 1e-9 &&
      Math.abs(norm[1] - cur[1]) < 1e-9 &&
      Math.abs(norm[2] - cur[2]) < 1e-9
    const sameFrame =
      frame === undefined || frame === this.settings?.frame || frameKey(frame ?? null) === this.frameKeyStr
    if (sameOrigin && sameFrame) return this
    const input: ScatterInput = { origin: norm }
    if (frame !== undefined) input.frame = frame
    return this.set(input)
  }

  private apply(): this {
    this.lastUpdateMs = -Infinity
    const layers = (this.input.layers ?? []).map(resolveLayer)
    const { origin: originInput, frame: frameInput, layers: _layers, ...rest } = this.input
    const frame = frameInput ?? null
    this.frameKeyStr = frameKey(frame)
    const origin = normalizeOrigin(originInput)
    const s: ScatterSettings = { ...DEFAULTS, ...rest, origin, frame, layers }
    this.settings = s

    if (frame) {
      const { origin: fo, east: e, up: u, north: n } = frame
      this.object.position.set(fo[0] - origin[0], fo[1] - origin[1], fo[2] - origin[2])
      _frameMat.makeBasis(
        _fx.set(e[0], e[1], e[2]).normalize(),
        _fy.set(u[0], u[1], u[2]).normalize(),
        _fz.set(-n[0], -n[1], -n[2]).normalize()
      )
      this.object.quaternion.setFromRotationMatrix(_frameMat)
    } else {
      this.object.position.set(origin[0] ? -origin[0] : 0, origin[1] ? -origin[1] : 0, origin[2] ? -origin[2] : 0)
      this.object.quaternion.identity()
    }
    this.object.updateMatrix()
    this.object.updateMatrixWorld(true)

    // Pools only depend on what is drawn; keep them (and the tiles' slots in them) when a layer's LODs are unchanged.
    const renderKeys = layers.map(renderKey)
    for (let i = 0; i < Math.max(layers.length, this.pools.length); i++) {
      if (renderKeys[i] === this.renderKeys[i]) continue
      for (const pool of this.pools[i] ?? []) if (pool) this.retire(pool)
      this.pools[i] = []
      this.epochs[i] = ++this.epoch
    }
    this.pools.length = layers.length
    this.epochs.length = layers.length
    this.renderKeys = renderKeys
    this.dists = layers.map(distancesOf)
    this.fades = layers.map(fadesOf)
    this.levelTiles = this.dists.map((d) => d.map((end) => pyramidLevel(end, s.tileReach)))
    this.shadows = layers.map((l) => [...l.lods, ...(l.impostor ? [l.impostor] : [])].map((d) => castsShadow(l, d)))
    this.extents = layers.map(extentOf)

    this.placing = resolveDensities(layers, this.rules, this.shared)
    this.jobTerrain =
      this.workers && isRule(this.terrain) && layers.every((l) => typeof l.density !== 'function') ? this.terrain : null

    const layoutKey = JSON.stringify([
      s.seed,
      s.tileSize,
      s.tileReach,
      s.heightCells,
      frameKey(frame),
      s.voxel,
      s.voxelSize
    ])
    if (layoutKey !== this.layoutKey) {
      this.layoutKey = layoutKey
      this.clearTiles()
    }

    // Group layers that share a point set and work out how far each group streams on each pyramid level.
    const byKey = new Map<string, number[]>()
    layers.forEach((l, i) => {
      const key = l.group ?? l.name
      byKey.set(key, [...(byKey.get(key) ?? []), i])
    })
    const groups = [...byKey].map(([key, idx]) => {
      const reach = s.tileReach.map(() => 0).concat(0)
      for (const i of idx)
        this.dists[i].forEach((end, lv) => {
          const L = this.levelTiles[i][lv]
          reach[L] = Math.max(reach[L], Math.min(s.maxDistance, end))
        })
      return { key, layers: idx, reach, placementKey: JSON.stringify(idx.map((i) => placementKey(layers[i]))) }
    })
    // Groups whose placement changed (or that are gone) leave every tile, through their old layer indices.
    const placement = new Map(groups.map((g) => [g.key, g.placementKey]))
    for (const group of this.groups) {
      if (placement.get(group.key) === group.placementKey) continue
      for (const tile of this.tiles.values()) this.dropGroup(tile, group)
    }
    this.groups = groups
    this.dirty = true
    return this
  }

  /**
   * Streams tiles in and out around the camera, generates pending ones within the budget, re-picks levels of detail
   * when the camera has moved far enough or tiles changed, and culls tiles against the view. Called automatically
   * when a `scene` was given (and by `<Scatter>`); otherwise call it once per frame.
   * @param budget Milliseconds for tile generation this frame. Defaults to `settings.buildBudget`.
   */
  update(budget: number = this.settings.buildBudget): void {
    this.stepWarmup(budget)
  }

  private stepWarmup(budget: number): number {
    this.lastUpdateMs = performance.now()
    this.stats.uploaded = 0
    const s = this.settings
    if (this.camera.matrixAutoUpdate) this.camera.updateMatrixWorld()
    this.object.updateMatrixWorld(true)
    const camWorld = this.camera.getWorldPosition(_v)
    const cam = this.worldToLocal(camWorld, _camLocal)
    this.cameraLocal.copy(cam)
    // Streaming depends only on local position. A budget-limited pass must resume even at rest; a turn only re-culls.
    if (!this.dirty && this.settledCamera.equals(cam)) {
      if (this.viewChanged()) this.refresh(cam, false)
      this.stats.pending = 0
      return 0
    }
    this.settledCamera.set(NaN, NaN, NaN)
    const frame = ++this.frame
    const h = 1 + s.lodHysteresis
    const pending: { tile: Tile; group: LayerGroup }[] = []

    for (let L = 0; L <= s.tileReach.length; L++) {
      const reach = Math.max(0, ...this.groups.map((g) => g.reach[L]))
      if (!reach) continue
      const ts = s.tileSize * 4 ** L
      const r = Math.ceil((reach * h) / ts)
      const ci = Math.floor(cam.x / ts)
      const cj = Math.floor(cam.z / ts)
      for (let i = ci - r; i <= ci + r; i++) {
        for (let j = cj - r; j <= cj + r; j++) {
          const flat = Math.hypot(
            Math.max(i * ts - cam.x, 0, cam.x - (i + 1) * ts),
            Math.max(j * ts - cam.z, 0, cam.z - (j + 1) * ts)
          )
          if (flat >= reach * h) continue
          const key = `${L}:${i},${j}`
          let tile = this.tiles.get(key)
          if (!tile) {
            const ground = this.sampleHeight((i + 0.5) * ts, (j + 0.5) * ts)
            tile = {
              level: L,
              ix: i,
              iz: j,
              size: ts,
              dist: flat,
              seen: 0,
              groups: new Map(),
              placers: new Map(),
              ground,
              heights: null,
              job: 0
            }
            this.tiles.set(key, tile)
          }
          // The camera's height above the tile counts too (less the tile's size, for its relief), so a camera far
          // above the ground streams none of what is under it.
          const dy = cam.y - tile.ground - ts
          const dist = dy > 0 ? Math.hypot(flat, dy) : flat
          tile.seen = frame
          tile.dist = dist
          for (const group of this.groups) {
            const range = group.reach[L]
            const has = tile.groups.has(group.key)
            if (!has && dist < range) pending.push({ tile, group })
            else if (dist >= range * h) {
              if (has) this.dirty = true
              this.dropGroup(tile, group)
            }
          }
        }
      }
    }
    for (const [key, tile] of this.tiles) {
      if (tile.seen !== frame) {
        for (const group of this.groups) this.dropGroup(tile, group)
        this.cancelJob(tile)
        this.tiles.delete(key)
        this.dirty = true
      }
    }

    pending.sort((a, b) => a.tile.dist - b.tile.dist)
    const start = performance.now()
    let builtCount = 0
    if (this.jobTerrain) this.submit(pending, this.jobTerrain)
    else {
      let farMs = 0
      let farStepped = false // the far tiles get one step a frame at least, whatever the cap
      for (const { tile, group } of pending) {
        const far = tile.level > 0
        if (far && farStepped && farMs >= s.farBuildBudget) continue
        const t0 = performance.now()
        // A big tile resumes where it stopped next frame, so the budget holds inside a tile too (a far one's at what
        // is left of the far budget, and the near tiles after it still get the rest).
        const deadline = far ? Math.min(start + budget, t0 + s.farBuildBudget - farMs) : start + budget
        const tg = this.generate(tile, group, deadline)
        if (far) {
          farMs += performance.now() - t0
          farStepped = true
        }
        if (tg) {
          tile.groups.set(group.key, tg)
          builtCount++
          this.dirty = true
        } else if (!far) break
        if (performance.now() - start > budget) break
      }
    }
    // A tile's height lattice is only needed while some of its groups are still to build.
    for (const tile of this.tiles.values())
      if (tile.heights && this.groups.every((g) => !(tile.dist < g.reach[tile.level]) || tile.groups.has(g.key)))
        tile.heights = null

    const moved = cam.distanceToSquared(this.lastRefresh) > s.refreshDistance * s.refreshDistance
    if (this.dirty || moved) this.refresh(cam, true)
    else if (this.viewChanged()) this.refresh(cam, false)
    if (builtCount === pending.length) this.settledCamera.copy(cam)
    this.stats.pending = Math.max(0, pending.length - builtCount)
    return this.stats.pending
  }

  /**
   * Instances within `radius` of world (x, z), for gameplay and collision. Deterministic: tiles that are not streamed
   * in are generated on the fly (not cached), so results don't depend on where the camera is. Each group answers from
   * the finest pyramid level it streams on.
   */
  query(x: number, z: number, radius: number): ScatterInstance[] {
    const s = this.settings
    const out: ScatterInstance[] = []
    const r2 = radius * radius
    const built = new Map<string, Tile>()
    for (const group of this.groups) {
      const L = Math.max(
        0,
        group.reach.findIndex((r) => r > 0)
      )
      const ts = s.tileSize * 4 ** L
      for (let i = Math.floor((x - radius) / ts); i <= Math.floor((x + radius) / ts); i++) {
        for (let j = Math.floor((z - radius) / ts); j <= Math.floor((z + radius) / ts); j++) {
          const key = `${L}:${i},${j}`
          let tile = this.tiles.get(key) ?? built.get(key)
          if (!tile) {
            tile = {
              level: L,
              ix: i,
              iz: j,
              size: ts,
              dist: 0,
              seen: 0,
              groups: new Map(),
              placers: new Map(),
              ground: NaN,
              heights: null,
              job: 0
            }
            built.set(key, tile)
          }
          const tg = tile.groups.get(group.key) ?? this.generate(tile, group)
          if (!tg) continue
          group.layers.forEach((li, k) => {
            const data = tg.layers[k].data
            for (let o = 0; o < data.length; o += INSTANCE_STRIDE) {
              const dx = data[o + 12] - x
              const dz = data[o + 14] - z
              if (dx * dx + dz * dz > r2) continue
              out.push({
                layer: s.layers[li].name,
                x: data[o + 12],
                y: data[o + 13],
                z: data[o + 14],
                scale: data[o + 17],
                yaw: data[o + 16],
                random: data[o + 19]
              })
            }
          })
        }
      }
    }
    return out
  }

  /**
   * Removes the scatter from the scene and drops its layers and pools (reclaimed by GC, see `retire`). Layer
   * geometries and materials are yours to dispose. A late `update()` — an animation frame after `beforeunload`, or a
   * scene hook restored by another object's unhook — then has nothing to draw instead of indexing dropped pools.
   */
  dispose(): void {
    this.unhook()
    this.reset()
    this.clearTiles()
    this.object.removeFromParent()
  }

  /**
   * Places a group on a tile until `deadline` (a `performance.now()` time): null if not done yet, and the next call
   * resumes where this one stopped. The default places it all at once.
   */
  private generate(tile: Tile, group: LayerGroup, deadline = Infinity): TileGroup | null {
    let placer = tile.placers.get(group.key)
    if (!placer) {
      const s = this.settings
      const x0 = tile.ix * tile.size
      const z0 = tile.iz * tile.size
      if (s.heightCells > 0)
        tile.heights ??= buildTileHeights(x0, z0, tile.size, this.sampleHeight, s.heightCells, 0.05 * 4 ** tile.level)
      const layers = group.layers.map((i) => this.placing[i])
      placer = tilePlacer(layers, x0, z0, tile.size, groupSeed(s.seed, group.key), this.sampleHeight, s, tile.heights)
    }
    const data = placer(deadline)
    if (!data) {
      tile.placers.set(group.key, placer)
      return null
    }
    tile.placers.delete(group.key)
    return this.tileGroup(group, data)
  }

  /** Hands each tile's pending groups (nearest tiles first) to the worker pool, one job per tile. */
  private submit(pending: { tile: Tile; group: LayerGroup }[], terrain: RuleSpec) {
    const s = this.settings
    const byTile = new Map<Tile, LayerGroup[]>()
    for (const { tile, group } of pending) if (!tile.job) byTile.set(tile, [...(byTile.get(tile) ?? []), group])
    for (const [tile, groups] of byTile) {
      const id = ++this.jobs
      tile.job = id
      const request: ScatterTileJob = {
        x0: tile.ix * tile.size,
        z0: tile.iz * tile.size,
        size: tile.size,
        seed: s.seed,
        terrain,
        voxel: { voxel: s.voxel, voxelSize: s.voxelSize },
        heightCells: s.heightCells,
        maxDeviation: 0.05 * 4 ** tile.level,
        groups: groups.map((g) => ({ key: g.key, layers: g.layers.map((i) => placementOf(s.layers[i])) }))
      }
      this.workers!.run(SCATTER_TILE_JOB, request, { key: this.jobKey(id), priority: tile.dist }).then(
        (data) => this.receive(tile, id, groups, data),
        (err: Error) => {
          if (tile.job === id) tile.job = 0
          if (err?.name === 'AbortError') return
          // A worker that cannot build tiles (no handler, a failing rule) hands them back to this thread.
          console.error('threejs-scatter: tile job failed, building on the main thread', err)
          this.jobTerrain = null
        }
      )
    }
  }

  /** A tile job's result: groups still wanted (and placed by the same rules) join the tile. */
  private receive(tile: Tile, id: number, groups: LayerGroup[], data: Float32Array[][]) {
    if (tile.job !== id || this.tiles.get(`${tile.level}:${tile.ix},${tile.iz}`) !== tile) return
    tile.job = 0
    groups.forEach((g, k) => {
      const cur = this.groups.find((c) => c.key === g.key)
      if (!cur || cur.placementKey !== g.placementKey || tile.groups.has(cur.key)) return
      if (!(tile.dist < cur.reach[tile.level])) return
      tile.groups.set(cur.key, this.tileGroup(cur, data[k]))
      this.dirty = true
    })
  }

  private jobKey(id: number) {
    return `scatter:${this.uid}:${id}`
  }

  private cancelJob(tile: Tile) {
    if (tile.job) this.workers?.cancel(this.jobKey(tile.job))
    tile.job = 0
  }

  private tileGroup(group: LayerGroup, data: Float32Array[]): TileGroup {
    let yMin = Infinity
    let yMax = -Infinity
    let radius = 0
    const layers = data.map((d, k) => {
      const n = d.length / INSTANCE_STRIDE
      for (let o = 13; o < d.length; o += INSTANCE_STRIDE) {
        yMin = Math.min(yMin, d[o])
        yMax = Math.max(yMax, d[o])
      }
      if (n) radius = Math.max(radius, this.extents[group.layers[k]] ?? 0)
      return {
        data: d,
        lod: new Int8Array(n).fill(-1),
        slot: new Int32Array(2 * n).fill(-1),
        epoch: this.epochs[group.layers[k]],
        uniform: -1,
        visible: false
      }
    })
    return { layers, yMin, yMax, radius }
  }

  /** Takes a group's instances out of the slabs and forgets it. */
  private dropGroup(tile: Tile, group: LayerGroup) {
    tile.placers.delete(group.key)
    const tg = tile.groups.get(group.key)
    tile.groups.delete(group.key)
    if (!tg) return
    tg.layers.forEach((tl, k) => {
      const li = group.layers[k]
      if (li === undefined || tl.epoch !== this.epochs[li]) return
      for (let n = 0; n < tl.lod.length; n++) this.setMembership(tl, n, li, tile.level, -1, false)
    })
  }

  /** Drops every tile and empties every slab (their meshes stay for the next tiles). */
  private clearTiles() {
    for (const tile of this.tiles.values()) this.cancelJob(tile)
    this.tiles.clear()
    for (const pools of this.pools)
      for (const pool of pools ?? []) {
        if (!pool) continue
        pool.count = 0
        pool.owners.fill(null)
        pool.dirty.length = 0
      }
    for (let i = 0; i < this.epochs.length; i++) this.epochs[i] = ++this.epoch
  }

  /** Whether the view (camera projection × view × scatter placement) changed since the last refresh. */
  private viewChanged(): boolean {
    _view
      .multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
      .multiply(this.object.matrixWorld)
    return !_view.equals(this.lastView)
  }

  /**
   * Re-picks levels of detail (when `moved`) and culls tile groups against the view, moving instances between slabs.
   * Whole tiles inside one level are handled in O(1); only tiles straddling a level's distance go instance by instance.
   */
  private refresh(cam: Vector3, moved: boolean) {
    const s = this.settings
    if (moved) {
      this.lastRefresh.copy(cam)
      this.dirty = false
    }
    _view
      .multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
      .multiply(this.object.matrixWorld)
    this.lastView.copy(_view)
    _frustum.setFromProjectionMatrix(_view, this.camera.coordinateSystem, (this.camera as any).reversedDepth)
    const pad = s.refreshDistance
    let instances = 0
    let culled = 0

    for (const tile of this.tiles.values()) {
      const x0 = tile.ix * tile.size
      const z0 = tile.iz * tile.size
      for (const group of this.groups) {
        const tg = tile.groups.get(group.key)
        if (!tg) continue
        _box.min.set(x0 - tg.radius, tg.yMin - tg.radius, z0 - tg.radius)
        _box.max.set(x0 + tile.size + tg.radius, tg.yMax + tg.radius, z0 + tile.size + tg.radius)
        const visible = tg.yMin <= tg.yMax && _frustum.intersectsBox(_box)
        if (!visible && tg.yMin <= tg.yMax) culled++
        // Distance range of the group's bases (3D, like each instance's distance).
        const ex = Math.max(x0 - cam.x, 0, cam.x - x0 - tile.size)
        const ey = Math.max(tg.yMin - cam.y, 0, cam.y - tg.yMax)
        const ez = Math.max(z0 - cam.z, 0, cam.z - z0 - tile.size)
        const dmin = Math.hypot(ex, ey, ez)
        const dmax = Math.hypot(
          Math.max(Math.abs(cam.x - x0), Math.abs(cam.x - x0 - tile.size)),
          Math.max(Math.abs(cam.y - tg.yMin), Math.abs(cam.y - tg.yMax)),
          Math.max(Math.abs(cam.z - z0), Math.abs(cam.z - z0 - tile.size))
        )
        group.layers.forEach((li, k) => {
          const tl = tg.layers[k]
          const n = tl.lod.length
          instances += n
          if (!n) return
          const stale = tl.epoch !== this.epochs[li]
          if (stale) {
            tl.lod.fill(-1)
            tl.slot.fill(-1)
            tl.epoch = this.epochs[li]
            tl.uniform = -1
          }
          const wasVisible = tl.visible
          if (!moved && !stale && visible === wasVisible) return
          const uniform = moved || stale ? this.classify(li, tile.level, dmin, dmax, pad) : tl.uniform
          tl.visible = visible
          if (uniform !== PER_INSTANCE) {
            if (uniform === tl.uniform && !stale && visible === wasVisible) return
            for (let i = 0; i < n; i++) this.setMembership(tl, i, li, tile.level, uniform, visible)
            tl.uniform = uniform
            return
          }
          tl.uniform = PER_INSTANCE
          if (!moved && !stale) {
            for (let i = 0; i < n; i++) this.setMembership(tl, i, li, tile.level, tl.lod[i], visible)
            return
          }
          this.sortInstances(tl, li, tile.level, cam, visible, pad)
        })
      }
    }

    let visibleCount = 0
    let meshes = 0
    for (const pools of this.pools)
      for (const pool of pools ?? []) {
        if (!pool) continue
        this.stats.uploaded += finishPool(pool)
        visibleCount += pool.count
        if (pool.count) meshes += pool.meshes.length
      }
    this.stats.tiles = this.tiles.size
    this.stats.instances = instances
    this.stats.visible = visibleCount
    this.stats.meshes = meshes
    this.stats.culled = culled
  }

  /**
   * The level every instance of layer `li` in a tile group with bases between `dmin` and `dmax` from the camera gets,
   * whatever level it had (hysteresis and crossfade bands included): -1 when none of them draws from this pyramid
   * level, or {@link PER_INSTANCE} when they need sorting one by one.
   */
  private classify(li: number, tileLevel: number, dmin: number, dmax: number, pad: number): number {
    const dists = this.dists[li]
    const fades = this.fades[li]
    const levels = this.levelTiles[li]
    const h = this.settings.lodHysteresis
    const n = dists.length
    const plain = (d: number) => {
      const l = selectLod(d, dists)
      return l < 0 ? n : l
    }
    let lo = plain(dmin / (1 + h) - pad)
    let hi = plain(dmax / Math.max(1e-6, 1 - h) + pad)
    if (lo === hi && lo < n && levels[lo] === tileLevel) {
      const fadesOut = fades[lo] > 0 && dmax >= dists[lo] - fades[lo] - pad
      const fadesIn = lo > 0 && fades[lo - 1] > 0 && dmin < dists[lo - 1] + pad
      return fadesOut || fadesIn ? PER_INSTANCE : lo
    }
    // Crossfade bands also draw the neighbouring level.
    if (hi < n && fades[hi] > 0) hi++
    if (lo > 0 && fades[lo - 1] > 0) lo--
    for (let l = lo; l <= Math.min(hi, n - 1); l++) if (levels[l] === tileLevel) return PER_INSTANCE
    return -1
  }

  /** Picks each instance's level by its own distance (with hysteresis and crossfade bands) and updates its slabs. */
  private sortInstances(tl: TileLayer, li: number, tileLevel: number, cam: Vector3, visible: boolean, pad: number) {
    const dists = this.dists[li]
    const fades = this.fades[li]
    const h = this.settings.lodHysteresis
    const { data, lod } = tl
    for (let n = 0, o = 0; n < lod.length; n++, o += INSTANCE_STRIDE) {
      const dx = data[o + 12] - cam.x
      const dy = data[o + 13] - cam.y
      const dz = data[o + 14] - cam.z
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      const plain = selectLod(d, dists)
      let near = -1
      if (plain >= 0 && fades[plain] > 0 && d >= dists[plain] - fades[plain] - pad) near = plain
      else if (plain > 0 && fades[plain - 1] > 0 && d < dists[plain - 1] + pad) near = plain - 1
      let level: number
      if (near >= 0) level = near + BOTH
      else {
        level = selectLod(d, dists, lod[n] >= BOTH ? lod[n] - BOTH : lod[n], h)
        // No hysteresis across a crossfade: its band already keeps the switch from flickering.
        if (level !== plain && fades[Math.min(level, plain)] > 0) level = plain
      }
      this.setMembership(tl, n, li, tileLevel, level, visible)
    }
  }

  /**
   * Moves instance `n` of a tile layer to level `next` (`near + BOTH` for both levels of a crossfade): it joins the
   * slabs of the levels it now draws at, from this pyramid level and in view (or casting shadows), and leaves the rest.
   */
  private setMembership(tl: TileLayer, n: number, li: number, tileLevel: number, next: number, visible: boolean) {
    const prev = tl.lod[n]
    tl.lod[n] = next
    const keep = (level: number) => this.levelTiles[li][level] === tileLevel && (visible || this.shadows[li][level])
    const na = next >= BOTH ? next - BOTH : next
    const nb = next >= BOTH ? na + 1 : na
    // Slots are keyed by level parity: an instance draws at no more than two neighbouring levels.
    if (prev >= 0) {
      const pa = prev >= BOTH ? prev - BOTH : prev
      for (let level = pa; level <= (prev >= BOTH ? pa + 1 : pa); level++) {
        const key = 2 * n + (level & 1)
        const slot = tl.slot[key]
        if (slot < 0 || (next >= 0 && level >= na && level <= nb && keep(level))) continue
        removeSlot(this.pools[li][level]!, slot)
        tl.slot[key] = -1
      }
    }
    if (next < 0) return
    for (let level = na; level <= nb; level++) {
      const key = 2 * n + (level & 1)
      if (tl.slot[key] >= 0 || !keep(level)) continue
      const pool = this.pool(li, level)
      if (pool) tl.slot[key] = addSlot(pool, tl, n, key)
    }
  }

  /** The slab of layer `li` at `level`, created on first use and grown (into a new buffer) when full. */
  private pool(li: number, level: number): Pool | null {
    const pools = this.pools[li]
    const pool = pools[level] ?? null
    if (pool && pool.count < pool.capacity) return pool
    const layer = this.settings.layers[li]
    if (level >= layer.lods.length && !layer.impostor) return null
    // Nearer levels first, so the scene lists a layer's slabs in level order.
    if (!pool) for (let l = 0; l < level; l++) if (!pools[l]) pools[l] = this.createPool(li, l, MIN_CAPACITY)
    const capacity = pool ? pool.capacity * 2 : MIN_CAPACITY // generous: every resize is a new GPU buffer
    const next = this.createPool(li, level, capacity)
    if (pool) {
      // Same slots in a bigger buffer: owners keep their slot numbers.
      next.count = pool.count
      next.matrix?.set(pool.matrix!.subarray(0, pool.count * 16))
      next.params.set(pool.params.subarray(0, pool.count * 4))
      next.position?.set(pool.position!.subarray(0, pool.count * 4))
      for (let s = 0; s < pool.count; s++) next.owners[s] = pool.owners[s]
      next.ownerKey.set(pool.ownerKey.subarray(0, pool.count))
      for (let s = 0; s < pool.count; s++) next.dirty.push(s)
      this.retire(pool)
    }
    pools[level] = next
    return next
  }

  private createPool(li: number, level: number, capacity: number): Pool {
    const layer = this.settings.layers[li]
    const impostor = level >= layer.lods.length
    const lod = impostor ? layer.impostor! : layer.lods[level]
    const params = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    const meshes: Pool['meshes'] = []
    let matrices: InstancedBufferAttribute | null = null
    let position: InstancedBufferAttribute | null = null
    // Crossfade band of the level: (fade-in start, width, fade-out start, width), see scatterFadeMask().
    const fades = this.fades[li]
    const fadeIn = level > 0 ? fades[level - 1] : 0
    const fadeOut = fades[level] ?? 0
    const band = new Vector4(
      fadeIn > 0 ? layer.lods[level - 1].distance - fadeIn : -1e9,
      fadeIn || 1,
      fadeOut > 0 ? lod.distance - fadeOut : 1e9,
      fadeOut || 1
    )
    if (impostor) {
      position = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
      const geometry = shareGeometry(lod.geometry, new InstancedBufferGeometry())
      geometry.setAttribute('scatterPosition', position)
      geometry.setAttribute('scatterParams', params)
      geometry.instanceCount = 0
      const mesh = new Mesh(geometry, lod.material)
      mesh.userData = { scatterCamera: this.cameraLocal, scatterFade: band }
      meshes.push(mesh)
    } else {
      // One InstancedMesh per material group, never a material array: three.js draws every object with a single
      // override material in shadow passes, keyed by object, so the groups of a multi-material mesh would share one
      // shadow render object and rebuild it (and its binding buffers) for each group, every frame.
      const parts = Array.isArray(lod.material)
        ? lod.geometry.groups.map((g) => ({
            material: (lod.material as Material[])[g.materialIndex ?? 0],
            start: g.start,
            count: g.count
          }))
        : [{ material: lod.material, start: 0, count: Infinity }]
      matrices = new InstancedBufferAttribute(new Float32Array(capacity * 16), 16)
      // Crossfading levels also carry each instance's base position for scatterFadeMask().
      if (fadeIn > 0 || fadeOut > 0) position = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
      for (const part of parts) {
        if (!part.material) continue
        // A per-part wrapper sharing the level's buffers, plus the pool's shared per-instance attributes.
        const geometry = shareGeometry(lod.geometry, new BufferGeometryClass(), false)
        geometry.setDrawRange(part.start, part.count)
        geometry.setAttribute('scatterParams', params)
        if (position) geometry.setAttribute('scatterPosition', position)
        const mesh = new InstancedMesh(geometry, part.material, 0)
        mesh.instanceMatrix = matrices
        if (position) mesh.userData = { scatterCamera: this.cameraLocal, scatterFade: band }
        meshes.push(mesh)
      }
    }
    for (const mesh of meshes) {
      const material = mesh.material as Material
      mesh.name = `${layer.name}:${impostor ? 'impostor' : `lod${level}`}${meshes.length > 1 ? `:${material.name || meshes.indexOf(mesh)}` : ''}`
      mesh.frustumCulled = false // one slab spans the whole scatter; tiles are culled before they enter it
      mesh.matrixAutoUpdate = false
      mesh.castShadow = castsShadow(layer, lod)
      mesh.receiveShadow = layer.receiveShadow
      mesh.visible = false
      this.object.add(mesh)
    }
    const attributes = [params, matrices, position].filter((a): a is InstancedBufferAttribute => !!a)
    return {
      meshes,
      capacity,
      impostor,
      count: 0,
      matrix: (matrices?.array as Float32Array) ?? null,
      params: params.array as Float32Array,
      position: (position?.array as Float32Array) ?? null,
      attributes,
      bytes: attributes.reduce((b, a) => b + a.itemSize * 4, 0),
      owners: new Array(capacity).fill(null),
      ownerKey: new Int32Array(capacity),
      dirty: []
    }
  }

  /**
   * Takes a pool out of the scene. Its meshes and geometries are deliberately not `dispose()`d: each geometry shares
   * the level's index and vertex buffers, and disposing it would free those GPU buffers while live pools still draw
   * with them. Unreferenced pools are reclaimed by garbage collection instead.
   */
  private retire(pool: Pool) {
    for (const mesh of pool.meshes) mesh.removeFromParent()
  }

  private worldToLocal(world: Vector3, out: Vector3): Vector3 {
    const m = this.object.matrixWorld.elements
    const dx = world.x - m[12]
    const dy = world.y - m[13]
    const dz = world.z - m[14]
    const sx = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] || 1
    const sy = m[4] * m[4] + m[5] * m[5] + m[6] * m[6] || 1
    const sz = m[8] * m[8] + m[9] * m[9] + m[10] * m[10] || 1
    return out.set(
      (dx * m[0] + dy * m[1] + dz * m[2]) / sx,
      (dx * m[4] + dy * m[5] + dz * m[6]) / sy,
      (dx * m[8] + dy * m[9] + dz * m[10]) / sz
    )
  }
}

/** Writes instance `n` of `tl` into a new slot at the end of `pool`. */
function addSlot(pool: Pool, tl: TileLayer, n: number, key: number): number {
  const s = pool.count++
  const d = tl.data
  const o = n * INSTANCE_STRIDE
  if (pool.matrix) for (let k = 0; k < 16; k++) pool.matrix[s * 16 + k] = d[o + k]
  pool.params[s * 4] = d[o + 16]
  pool.params[s * 4 + 1] = d[o + 18]
  pool.params[s * 4 + 2] = d[o + 19]
  if (pool.position) {
    pool.position[s * 4] = d[o + 12]
    pool.position[s * 4 + 1] = d[o + 13]
    pool.position[s * 4 + 2] = d[o + 14]
    pool.position[s * 4 + 3] = d[o + 17]
  }
  pool.owners[s] = tl
  pool.ownerKey[s] = key
  pool.dirty.push(s)
  return s
}

/** Frees `slot`: the slab's last instance moves into it, so the drawn range stays contiguous. */
function removeSlot(pool: Pool, slot: number) {
  const last = --pool.count
  if (slot !== last) {
    pool.matrix?.copyWithin(slot * 16, last * 16, last * 16 + 16)
    pool.params.copyWithin(slot * 4, last * 4, last * 4 + 4)
    pool.position?.copyWithin(slot * 4, last * 4, last * 4 + 4)
    const owner = pool.owners[last]!
    pool.owners[slot] = owner
    pool.ownerKey[slot] = pool.ownerKey[last]
    owner.slot[pool.ownerKey[last]] = slot
    pool.dirty.push(slot)
  }
  pool.owners[last] = null
}

/** Uploads the slots written since the last call (coalesced into a few ranges) and sets the draw counts; returns bytes. */
function finishPool(pool: Pool): number {
  let bytes = 0
  if (pool.dirty.length) {
    const slots = pool.dirty.filter((s) => s < pool.count).sort((a, b) => a - b)
    pool.dirty.length = 0
    const ranges: [number, number][] = []
    for (const s of slots) {
      const r = ranges[ranges.length - 1]
      if (r && s <= r[1] + RANGE_GAP) r[1] = Math.max(r[1], s + 1)
      else ranges.push([s, s + 1])
    }
    // Few large writes beat many small ones (each range is one writeBuffer / bufferSubData).
    if (ranges.length > MAX_RANGES) ranges.splice(0, ranges.length, [ranges[0][0], ranges[ranges.length - 1][1]])
    for (const attr of pool.attributes) {
      for (const [a, b] of ranges) attr.addUpdateRange(a * attr.itemSize, (b - a) * attr.itemSize)
      // Ranges pile up while a pool is not drawn (three.js clears them on upload): keep them few.
      if (attr.updateRanges.length > 2 * MAX_RANGES) {
        const lo = Math.min(...attr.updateRanges.map((r) => r.start))
        const hi = Math.max(...attr.updateRanges.map((r) => r.start + r.count))
        attr.clearUpdateRanges()
        attr.addUpdateRange(lo, hi - lo)
      }
      attr.needsUpdate = true
    }
    for (const [a, b] of ranges) bytes += (b - a) * pool.bytes
  }
  for (const mesh of pool.meshes) {
    if (pool.impostor) (mesh.geometry as InstancedBufferGeometry).instanceCount = pool.count
    else (mesh as InstancedMesh).count = pool.count
    mesh.visible = pool.count > 0
  }
  return bytes
}

/** A new geometry sharing `source`'s index, attributes, bounds and (optionally) groups; its own instance attributes go on top. */
function shareGeometry<T extends BufferGeometry>(source: BufferGeometry, target: T, groups = true): T {
  target.setIndex(source.index)
  for (const [name, attr] of Object.entries(source.attributes)) target.setAttribute(name, attr)
  if (groups) for (const g of source.groups) target.addGroup(g.start, g.count, g.materialIndex)
  target.boundingBox = source.boundingBox
  target.boundingSphere = source.boundingSphere
  return target
}

/** End distance of each level of a layer: mesh levels then the impostor. */
function distancesOf(layer: ScatterLayer): number[] {
  const d = layer.lods.map((l) => l.distance)
  if (layer.impostor) d.push(layer.impostor.distance)
  return d
}

/** Crossfade width ending at each mesh level's distance; 0 when it switches (and for a last mesh level without impostor). */
function fadesOf(layer: ScatterLayer): number[] {
  return layer.lods.map((l, i) => (i + 1 < layer.lods.length || layer.impostor ? Math.max(0, l.fade ?? 0) : 0))
}

let scatterIds = 0

function isRule(t: unknown): t is RuleSpec {
  return typeof t === 'object' && t !== null && typeof (t as RuleSpec).rule === 'string'
}

/** A layer's placement rules alone (what a worker needs: plain data once densities are numbers or rule specs). */
function placementOf(l: ScatterLayer): PlacementRules {
  const { lods: _lods, impostor: _impostor, castShadow: _cast, receiveShadow: _receive, ...rules } = l
  return rules
}

/** Pyramid level a level of detail ending at `end` metres streams on (see `ScatterSettings.tileReach`). */
function pyramidLevel(end: number, reach: readonly number[]): number {
  const L = reach.findIndex((r) => end <= r)
  return L < 0 ? reach.length : L
}

function castsShadow(layer: ScatterLayer, lod: ScatterLOD): boolean {
  return lod.castShadow ?? layer.castShadow
}

/** How far an instance of `layer` reaches from its base at the largest scale (for culling tiles). */
function extentOf(layer: ScatterLayer): number {
  let r = 0
  for (const lod of [...layer.lods, ...(layer.impostor ? [layer.impostor] : [])]) {
    if (!lod.geometry.boundingSphere) lod.geometry.computeBoundingSphere()
    const s = lod.geometry.boundingSphere
    if (s && Number.isFinite(s.radius)) r = Math.max(r, s.center.length() + s.radius)
  }
  return r * Math.max(Math.abs(layer.scale[0]), Math.abs(layer.scale[1]))
}

function placementKey(l: ScatterLayer): unknown[] {
  return [
    l.name,
    l.spacing,
    typeof l.density === 'function' ? 'fn' : l.density,
    l.minSlope,
    l.maxSlope,
    l.minHeight,
    l.maxHeight,
    l.cluster,
    l.scale,
    l.align,
    l.randomYaw,
    l.tilt,
    l.sink,
    l.colorVariation
  ].map((v) => (v === Infinity ? 'inf' : v === -Infinity ? '-inf' : v))
}

const ids = new WeakMap<object, number>()
let nextId = 1
function idOf(o: object): number {
  let id = ids.get(o)
  if (!id) ids.set(o, (id = nextId++))
  return id
}

function renderKey(l: ScatterLayer): string {
  const lod = (d: ScatterLOD) => [
    d.distance,
    idOf(d.geometry),
    (Array.isArray(d.material) ? d.material : [d.material]).map(idOf),
    d.castShadow,
    d.fade
  ]
  return JSON.stringify([l.lods.map(lod), l.impostor && lod(l.impostor), l.castShadow, l.receiveShadow])
}

/**
 * Disposes every geometry, material and material texture used by `layers` (each once). Handy when the layers were
 * generated just for one scatter, e.g. by `createVegetationLayers` in threejs-trees.
 */
export function disposeLayers(layers: readonly Pick<ScatterLayer, 'lods' | 'impostor'>[]): void {
  const done = new Set<object>()
  const free = (o: { dispose(): void } | null | undefined) => {
    if (!o || done.has(o)) return
    done.add(o)
    o.dispose()
  }
  for (const layer of layers) {
    for (const lod of [...layer.lods, ...(layer.impostor ? [layer.impostor] : [])]) {
      free(lod.geometry)
      for (const m of Array.isArray(lod.material) ? lod.material : [lod.material]) {
        for (const v of Object.values(m)) if ((v as Texture | null)?.isTexture) free(v as Texture)
        free(m)
      }
    }
  }
}

const _v = new Vector3()
const _camLocal = new Vector3()
const _view = new Matrix4()
const _frustum = new Frustum()
const _box = new Box3()
const _frameMat = new Matrix4()
const _fx = new Vector3()
const _fy = new Vector3()
const _fz = new Vector3()

/**
 * Minimum instances per pooled mesh. three.js draws instanced meshes whose matrices fit a uniform buffer (64 KB on
 * most WebGPU devices = 1024 matrices) through a uniform array baked into the shader; pools that later grow past that
 * share cached node state with the old one and its uniform buffer gets reallocated while still in use. Starting
 * above the limit keeps every pool on the vertex-attribute path.
 */
const MIN_CAPACITY = 1100

/** Offset of a stored level that sits in a crossfade band: `near + BOTH` draws levels `near` and `near + 1`. */
const BOTH = 64

/** {@link TileLayer.uniform} of a tile layer whose instances are at different levels. */
const PER_INSTANCE = -2

/** Slots this close together upload as one range. */
const RANGE_GAP = 16
/** Most ranges uploaded per slab and update; more merge into one. */
const MAX_RANGES = 32
