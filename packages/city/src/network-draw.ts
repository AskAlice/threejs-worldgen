import type { LocalFrame, World } from 'threejs-biomes'
import { planPowerLine, type PropPlacement } from 'threejs-props'
import type { NetworkLink } from './network-regions.ts'
import type { NetworkType } from './population-network.ts'

/** How corridors are drawn: plain data, so a worker can build them. */
export interface CorridorDrawOptions {
  /** Drawn width of each paved or ballasted kind, metres (the cleared corridor is `network.widths`). */
  surface: Record<Exclude<NetworkType, 'powerline'>, number>
  /** Spacing of ribbon stations along a link, metres. */
  step: number
  /** Lift of ribbons above the ground, metres. */
  lift: number
  /** Spacing of pylons along power lines, metres. */
  pylonSpacing: number
  /** Nothing is drawn within `[x, z, radius]` (a demo's stage), or `null`. */
  clear: [number, number, number] | null
}

/** Default drawing: a 14 m highway, 7 m road, 3.5 m track and 6 m of rail ballast; pylons every 320 m. */
export const DEFAULT_CORRIDOR_DRAW: CorridorDrawOptions = {
  surface: { highway: 14, road: 7, track: 3.5, rail: 6 },
  step: 12,
  lift: 0.12,
  pylonSpacing: 320,
  clear: null
}

/** Ribbon geometry of a set of links, as typed arrays (two vertices per station, triangles between stations). */
export interface CorridorRibbons {
  /** `[x, y, z]` per vertex, local metres. */
  position: Float32Array
  /** Unit normal per vertex. */
  normal: Float32Array
  /** `[across, along]` per vertex: across is −1 (left edge) or 1 (right), along is metres from the link's start. */
  uv: Float32Array
  /** Kind per vertex: 0 highway, 1 road, 2 track, 3 rail. */
  kind: Float32Array
  /** Triangle indices. */
  index: Uint32Array
  /** Bounding sphere `[x, y, z, radius]`. */
  bounds: [number, number, number, number]
}

const KIND: Record<NetworkType, number> = { highway: 0, road: 1, track: 2, rail: 3, powerline: -1 }

/** Ground-draped ribbons for every link except power lines (each side follows the ground on its own). */
export function corridorRibbons(
  links: readonly NetworkLink[],
  frame: LocalFrame,
  draw: CorridorDrawOptions = DEFAULT_CORRIDOR_DRAW
): CorridorRibbons {
  const pos: number[] = [],
    nor: number[] = [],
    uv: number[] = [],
    kind: number[] = [],
    index: number[] = []
  const clear = draw.clear
  const blocked = (x: number, z: number) => clear !== null && Math.hypot(x - clear[0], z - clear[1]) < clear[2]
  for (const l of links) {
    if (l.type === 'powerline') continue
    const hw = draw.surface[l.type] / 2
    const st = resample(l.points, draw.step)
    let prev = -1 // vertex index of the previous station's left vertex in the current strip
    let along = 0
    for (let k = 0; k < st.length; k++) {
      const [x, z] = st[k]
      if (k > 0) along += Math.hypot(x - st[k - 1][0], z - st[k - 1][1])
      if (blocked(x, z)) {
        prev = -1
        continue
      }
      // Side direction: mitred average of the neighbouring segments' normals.
      const [ax, az] = st[Math.max(0, k - 1)],
        [bx, bz] = st[Math.min(st.length - 1, k + 1)]
      const tl = Math.hypot(bx - ax, bz - az) || 1
      const sx = -(bz - az) / tl,
        sz = (bx - ax) / tl
      const lx = x - sx * hw,
        lz = z - sz * hw,
        rx = x + sx * hw,
        rz = z + sz * hw
      const ly = frame.height(lx, lz) + draw.lift,
        ry = frame.height(rx, rz) + draw.lift
      const v = pos.length / 3
      pos.push(lx, ly, lz, rx, ry, rz)
      uv.push(-1, along, 1, along)
      kind.push(KIND[l.type], KIND[l.type])
      // Normal: across × along, tilted with the cross slope (along is near level for a normal's purpose).
      const nx = -(ry - ly) * sx,
        ny = 2 * hw,
        nz = -(ry - ly) * sz
      const nl = Math.hypot(nx, ny, nz) || 1
      nor.push(nx / nl, ny / nl, nz / nl, nx / nl, ny / nl, nz / nl)
      if (prev >= 0) index.push(prev, prev + 1, v, prev + 1, v + 1, v)
      prev = v
    }
  }
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity
  for (let i = 0; i < pos.length; i += 3) {
    minX = Math.min(minX, pos[i])
    maxX = Math.max(maxX, pos[i])
    minY = Math.min(minY, pos[i + 1])
    maxY = Math.max(maxY, pos[i + 1])
    minZ = Math.min(minZ, pos[i + 2])
    maxZ = Math.max(maxZ, pos[i + 2])
  }
  const bounds: [number, number, number, number] = pos.length
    ? [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2]
    : [0, 0, 0, 0]
  return {
    position: new Float32Array(pos),
    normal: new Float32Array(nor),
    uv: new Float32Array(uv),
    kind: new Float32Array(kind),
    index: new Uint32Array(index),
    bounds
  }
}

/** Pylons along every power line (`threejs-props` placements; each line wired on its own). */
export function corridorPylons(
  links: readonly NetworkLink[],
  world: World,
  frame: LocalFrame,
  seed: number,
  draw: CorridorDrawOptions = DEFAULT_CORRIDOR_DRAW
): PropPlacement[] {
  const out: PropPlacement[] = []
  const clear = draw.clear
  for (const l of links) {
    if (l.type !== 'powerline') continue
    const line = keyHash(l.key)
    for (const p of planPowerLine(l.points, world, { seed, spacing: draw.pylonSpacing, kind: 'pylon', line }, frame))
      if (!clear || Math.hypot(p.x - clear[0], p.z - clear[1]) >= clear[2]) out.push(p)
  }
  return out
}

// A 20-bit line id from a link key (threejs-props wires consecutive pylons that share one).
function keyHash(key: string): number {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619)
  return (h >>> 0) & 0xfffff
}

function resample(points: readonly (readonly [number, number])[], step: number): [number, number][] {
  const out: [number, number][] = [[points[0][0], points[0][1]]]
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1],
      [bx, bz] = points[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  return out
}
