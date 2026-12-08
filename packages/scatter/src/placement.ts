import { Matrix4, Quaternion, Vector3 } from 'three/webgpu'
import { DEFAULT_VOXEL, voxelSnap, type HeightFn, type VoxelOptions } from 'threejs-heightfield'
import { poissonDisk } from './poisson.ts'
import { fbm2, hash, hashString, mulberry32 } from './random.ts'

/** Clumping noise: instances gather in patches with clearings between them. */
export interface ScatterCluster {
  /** Size of the patches, in metres (noise wavelength). */
  scale: number
  /** 0..1: the share of land that is clearing. 0.5 = about half the ground is in a patch. */
  threshold: number
  /** 0 = no clumping, 1 = nothing at all in clearings. Values between thin clearings out partially. */
  strength: number
}

/** A density as a constant or a function of world position (for example a biome weight). */
export type DensityFn = (x: number, z: number) => number

/** The placement rules of one layer: where its instances go, and how each is scaled and turned. */
export interface PlacementRules {
  /** Layer name. Also seeds the layer's clumping noise, so renaming a layer moves its patches. */
  name: string
  /**
   * Layers with the same `group` share one blue-noise point set and never overlap: each point goes to at most one
   * layer, chosen by comparing a per-point random number against the layers' densities (in layer order). The group's
   * `spacing` is the first layer's. Defaults to the layer's own `name` (its own point set).
   */
  group?: string
  /** Minimum distance between instances, in metres (Poisson-disk radius). */
  spacing: number
  /**
   * Probability (0..1) of keeping each blue-noise point, constant or per world position. The function form lets
   * biome weights drive it. Within a group, densities that add up to more than 1 are normalised.
   */
  density: number | DensityFn
  /** Lowest terrain slope (rise / run) that gets instances. */
  minSlope: number
  /** Steepest terrain slope (rise / run) that gets instances. `Infinity` = no limit. */
  maxSlope: number
  /** Lowest terrain height, in metres. */
  minHeight: number
  /** Highest terrain height, in metres. */
  maxHeight: number
  /** Clumping into patches and clearings, or `null` for an even spread. */
  cluster: ScatterCluster | null
  /** Uniform scale range `[min, max]`; each instance picks a random value in it. */
  scale: [min: number, max: number]
  /** 0 = stand upright, 1 = tilt fully onto the terrain normal (rocks), anything between blends. */
  align: number
  /** Turn each instance by a random angle around its up axis. */
  randomYaw: boolean
  /** Maximum random lean of each instance away from vertical, in radians (applied before `align`). */
  tilt: number
  /** How far each instance is pushed into the ground, in metres (hides the base on slopes). */
  sink: number
  /**
   * Per-instance brightness variation, 0..1, sent as `scatterParams.y`: multiply it into your material's `colorNode`
   * (`scatterParamsNode().y`) before any weather, so snow and ash stay untinted. Not sent as `instanceColor`, which
   * three.js multiplies in after `colorNode`.
   */
  colorVariation: number
}

/** Defaults for every {@link PlacementRules} field except `name`. */
export const DEFAULT_PLACEMENT: Omit<PlacementRules, 'name'> = {
  spacing: 4,
  density: 1,
  minSlope: 0,
  maxSlope: Infinity,
  minHeight: -Infinity,
  maxHeight: Infinity,
  cluster: null,
  scale: [1, 1],
  align: 0,
  randomYaw: true,
  tilt: 0,
  sink: 0,
  colorVariation: 0
}

/**
 * Floats per placed instance in the arrays returned by {@link placeTile}:
 * `[0..15]` world matrix (column-major), `16` yaw (radians), `17` scale, `18` brightness tint, `19` random in [0, 1).
 */
export const INSTANCE_STRIDE = 20

const _m = new Matrix4()
const _q = new Quaternion()
const _qa = new Quaternion()
const _qt = new Quaternion()
const _n = new Vector3()
const _p = new Vector3()
const _s = new Vector3()
const UP = new Vector3(0, 1, 0)
const IDENTITY = new Quaternion()

/** Seed of a group's point set: derived from the scatter seed and the group name. */
export function groupSeed(seed: number, group: string): number {
  return hash(seed, hashString(group))
}

function buildScatterHeightGrid(
  x0: number,
  z0: number,
  size: number,
  height: HeightFn,
  needNormal: boolean,
  pointCount: number
) {
  const g = Math.max(5, Math.min(12, Math.ceil(Math.sqrt(pointCount) / 2.5)))
  const step = size / g
  const invStep = g / size
  const hCols = g + 3
  const cCols = g + 1
  const heights = new Float64Array(hCols * hCols)
  for (let hz = 0; hz < hCols; hz++) {
    const wz = z0 + (hz - 1) * step
    const row = hz * hCols
    for (let hx = 0; hx < hCols; hx++) heights[row + hx] = height(x0 + (hx - 1) * step, wz)
  }
  const dxArr = needNormal ? new Float32Array(cCols * cCols) : null
  const dzArr = needNormal ? new Float32Array(cCols * cCols) : null
  const devArr = new Float32Array(cCols * cCols)
  const inv2Step = 0.5 / step
  for (let cz = 0; cz < cCols; cz++) {
    const hz = cz + 1
    for (let cx = 0; cx < cCols; cx++) {
      const hx = cx + 1
      const ci = cz * cCols + cx
      const hc = heights[hz * hCols + hx]
      const hl = heights[hz * hCols + (hx - 1)]
      const hr = heights[hz * hCols + (hx + 1)]
      const hd = heights[(hz - 1) * hCols + hx]
      const hu = heights[(hz + 1) * hCols + hx]
      if (hc === hc && hl === hl && hr === hr && hd === hd && hu === hu) {
        if (dxArr && dzArr) {
          dxArr[ci] = (hr - hl) * inv2Step
          dzArr[ci] = (hu - hd) * inv2Step
        }
        devArr[ci] = Math.max(Math.abs(hl - 2 * hc + hr), Math.abs(hd - 2 * hc + hu)) * 0.25
      } else {
        devArr[ci] = Infinity
      }
    }
  }
  const smooth = new Uint8Array(g * g)
  for (let j = 0; j < g; j++) {
    for (let i = 0; i < g; i++) {
      const c00 = j * cCols + i
      const c10 = c00 + 1
      const c01 = c00 + cCols
      const c11 = c01 + 1
      const h00 = heights[(j + 1) * hCols + (i + 1)]
      const h10 = heights[(j + 1) * hCols + (i + 2)]
      const h01 = heights[(j + 2) * hCols + (i + 1)]
      const h11 = heights[(j + 2) * hCols + (i + 2)]
      if (h00 === h00 && h10 === h10 && h01 === h01 && h11 === h11) {
        const maxDev = Math.max(devArr[c00], devArr[c10], devArr[c01], devArr[c11])
        if (maxDev <= 0.05) smooth[j * g + i] = 1
      }
    }
  }
  return { x0, z0, size, g, invStep, hCols, cCols, heights, dxArr, dzArr, smooth }
}

const bilerpGrid = (arr: ArrayLike<number>, cols: number, i0: number, j0: number, tx: number, tz: number): number => {
  const i00 = j0 * cols + i0
  const a = arr[i00] + (arr[i00 + 1] - arr[i00]) * tx
  const b = arr[i00 + cols] + (arr[i00 + cols + 1] - arr[i00 + cols]) * tx
  return a + (b - a) * tz
}

/**
 * Places the instances of one group of layers (layers sharing a point set) inside one tile. Pure and deterministic:
 * the result depends only on the arguments, so tiles stitch and can be generated in any order (or in a worker).
 *
 * @param layers The group's layers, in priority order. `layers[0].spacing` sets the point spacing.
 * @param seed Usually {@link groupSeed}`(scatterSeed, groupName)`.
 * @param height Terrain height; points where it returns NaN are skipped.
 * @param voxel Voxel style: `voxel` > 0 pulls each base toward the centre of its `voxelSize` voxel column and its yaw
 *   toward a quarter turn, by that amount.
 * @returns One array per layer of {@link INSTANCE_STRIDE} floats per instance.
 */
export function placeTile(
  layers: readonly PlacementRules[],
  x0: number,
  z0: number,
  size: number,
  seed: number,
  height: HeightFn,
  voxel: VoxelOptions = DEFAULT_VOXEL
): Float32Array[] {
  const out = layers.map(() => [] as number[])
  if (!layers.length) return out.map(() => new Float32Array(0))
  const points = poissonDisk(x0, z0, size, layers[0].spacing, seed)
  const needNormal = layers.some((l) => l.minSlope > 0 || Number.isFinite(l.maxSlope) || l.align > 0)
  const clusterSeeds = layers.map((l) => hash(seed, hashString(l.name), 7))
  const probs = new Float64Array(layers.length)
  const pointCount = points.length / 3
  const hGrid = pointCount >= 96 ? buildScatterHeightGrid(x0, z0, size, height, needNormal, pointCount) : null

  for (let p = 0; p < points.length; p += 3) {
    const x = points[p]
    const z = points[p + 1]
    const u = points[p + 2]
    let y: number
    let dx = 0
    let dz = 0
    let usedGrid = false
    if (hGrid) {
      const lx = x - x0
      const lz = z - z0
      if (lx >= 0 && lx < size && lz >= 0 && lz < size) {
        const fx = lx * hGrid.invStep
        const fz = lz * hGrid.invStep
        const gi = Math.min(hGrid.g - 1, Math.floor(fx))
        const gj = Math.min(hGrid.g - 1, Math.floor(fz))
        if (hGrid.smooth[gj * hGrid.g + gi]) {
          const tx = fx - gi
          const tz = fz - gj
          y = bilerpGrid(hGrid.heights, hGrid.hCols, gi + 1, gj + 1, tx, tz)
          if (needNormal) {
            dx = bilerpGrid(hGrid.dxArr!, hGrid.cCols, gi, gj, tx, tz)
            dz = bilerpGrid(hGrid.dzArr!, hGrid.cCols, gi, gj, tx, tz)
          }
          usedGrid = true
        } else {
          y = height(x, z)
        }
      } else {
        y = height(x, z)
      }
    } else {
      y = height(x, z)
    }
    if (y !== y) continue
    let slope = 0
    if (needNormal) {
      if (!usedGrid) {
        const e = 0.5
        dx = (height(x + e, z) - height(x - e, z)) / (2 * e)
        dz = (height(x, z + e) - height(x, z - e)) / (2 * e)
        if (dx !== dx || dz !== dz) continue
      }
      slope = Math.hypot(dx, dz)
      _n.set(-dx, 1, -dz).normalize()
    }

    let total = 0
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i]
      let d = 0
      if (slope >= l.minSlope && slope <= l.maxSlope && y >= l.minHeight && y <= l.maxHeight) {
        d = typeof l.density === 'number' ? l.density : l.density(x, z)
        if (d > 0 && l.cluster && l.cluster.strength > 0) d *= clusterFactor(l.cluster, x, z, clusterSeeds[i])
      }
      probs[i] = d > 0 ? d : 0
      total += probs[i]
    }
    if (total <= 0) continue
    const norm = total > 1 ? total : 1
    let pick = -1
    let acc = 0
    for (let i = 0; i < layers.length; i++) {
      acc += probs[i] / norm
      if (u < acc) {
        pick = i
        break
      }
    }
    if (pick < 0) continue

    const l = layers[pick]
    const rand = mulberry32(hash(Math.floor(u * 4294967296), seed, pick))
    const yaw = voxelSnap(l.randomYaw ? rand() * Math.PI * 2 : 0, voxel.voxel, Math.PI / 2)
    const s = l.scale[0] + (l.scale[1] - l.scale[0]) * rand()
    const tint = 1 + (rand() * 2 - 1) * l.colorVariation
    _q.setFromAxisAngle(UP, yaw)
    if (l.tilt > 0) {
      const dir = rand() * Math.PI * 2
      _q.premultiply(_qt.setFromAxisAngle(_p.set(Math.cos(dir), 0, Math.sin(dir)), rand() * l.tilt))
    }
    if (l.align > 0 && needNormal) {
      _qa.setFromUnitVectors(UP, _n)
      _q.premultiply(_qt.slerpQuaternions(IDENTITY, _qa, Math.min(1, l.align)))
    }
    _p.set(x, y - l.sink, z)
    if (voxel.voxel > 0) {
      const { voxel: a, voxelSize: vs } = voxel
      _p.set(voxelSnap(x - vs / 2, a, vs) + vs / 2, voxelSnap(_p.y, a, vs), voxelSnap(z - vs / 2, a, vs) + vs / 2)
    }
    _m.compose(_p, _q, _s.set(s, s, s))
    const o = out[pick]
    for (let k = 0; k < 16; k++) o.push(_m.elements[k])
    o.push(yaw, s, tint, u)
  }
  return out.map((a) => new Float32Array(a))
}

/** 0..1 clumping multiplier of a {@link ScatterCluster} at (x, z). */
export function clusterFactor(c: ScatterCluster, x: number, z: number, seed: number): number {
  const n = fbm2(x / Math.max(c.scale, 1e-3), z / Math.max(c.scale, 1e-3), seed, 3)
  const t = Math.min(1, Math.max(0, (n - (c.threshold - 0.08)) / 0.16))
  const patch = t * t * (3 - 2 * t)
  return 1 - Math.min(1, c.strength) * (1 - patch)
}
