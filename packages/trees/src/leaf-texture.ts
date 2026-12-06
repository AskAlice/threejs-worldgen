import { mulberry32 } from 'threejs-scatter'
import type { LeafShape, LeafStyle } from './species.ts'

/**
 * RGBA8 pixels + companion tangent-space normal and surface (roughness, thickness, ridge/AO) maps of a procedurally
 * drawn leaf card; row 0 is the bottom (`v = 0`, where the card attaches). Transparent pixels carry dilated RGB from
 * the nearest opaque leaf pixel so mipmaps and alpha-to-coverage never show grey/white border halos.
 */
export interface LeafImage {
  /** RGBA, 4 bytes per pixel. RGB is dilated botanical detail (multiplied by the leaf colour), A is coverage. */
  data: Uint8Array
  /** Tangent-space normal map RGBA8 (`RGB = 0.5 + 0.5 * n`, `A = 255`), dilated across transparent borders. */
  normalData: Uint8Array
  /** Surface map RGBA8: `R` = roughness (0..1), `G` = thickness (0..1), `B` = ridge/height AO (0..1), `A = 255`. */
  surfaceData: Uint8Array
  /** Width and height in pixels. */
  size: number
}

type SprayKey = Exclude<LeafShape, 'none'> | Exclude<LeafStyle, 'default'>
type LeafKind = 'oval' | 'oak' | 'maple' | 'birch' | 'beech' | 'olive' | 'fern' | 'scale'

interface Stroke {
  ax: number
  ay: number
  bx: number
  by: number
  curve: number
  r0: number
  r1: number
  r: number
  g: number
  b: number
  rough: number
  thick: number
  ao: number
  z: number
  tiltX: number
  tiltY: number
}

interface Leaf {
  ox: number
  oy: number
  ax: number
  ay: number
  length: number
  width: number
  r: number
  g: number
  b: number
  rough: number
  thick: number
  ao: number
  z: number
  tiltX: number
  tiltY: number
  kind: LeafKind
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x
}

/** Distance from `p` to a quadratic curved tapered capsule `a -> b` with mid-offset `curve` along its left normal. */
function curvedCapsule(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  curve: number,
  r0: number,
  r1: number
): [d: number, along: number, sideDist: number] {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy || 1
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1)
  const len = Math.sqrt(len2)
  const nx = -dy / len
  const ny = dx / len
  const arc = 4 * t * (1 - t) * curve
  const cx = ax + dx * t + nx * arc
  const cy = ay + dy * t + ny * arc
  const vx = px - cx
  const vy = py - cy
  const rad = r0 + (r1 - r0) * t
  const dist = Math.hypot(vx, vy)
  const side = vx * nx + vy * ny
  return [dist - rad, t, side / Math.max(rad, 1e-4)]
}

/** Resolves a `(shape, style)` pair to a concrete morphological spray recipe. */
function resolveSpray(shape: LeafShape | LeafStyle, style?: LeafStyle): SprayKey {
  if (shape === 'palm' || shape === 'fern' || shape === 'blade') return shape
  if (style && style !== 'default') return style
  if (shape === 'none' || shape === 'default') return 'broad'
  return shape
}

/**
 * Evaluates a single botanical leaf blade in leaf-local coordinates `(x, y)` (origin at petiole base, `+y` along blade).
 */
function evalLeafBlade(
  x: number,
  y: number,
  l: Leaf
): { ld: number; h: number; cr: number; cg: number; cb: number; rough: number; thick: number; ao: number } | null {
  const len = l.length
  const t = y / len
  if (t < -0.18 || t > 1.15) return null

  let ld = Infinity
  let edge = 1
  let vein = 0
  let midrib = 0
  const tc = clamp(t, 0, 1)

  if (l.kind === 'maple') {
    const cy = 0.28 * len
    const dx = x
    const dy = y - cy
    const rad = Math.hypot(dx, dy)
    const ang = Math.atan2(dx, dy)
    const absA = Math.abs(ang)
    const g0 = Math.exp(-((ang / 0.27) ** 2)) * 0.72
    const g1 = Math.exp(-(((absA - 0.72) / 0.24) ** 2)) * 0.58
    const g2 = Math.exp(-(((absA - 1.38) / 0.21) ** 2)) * 0.36
    const body = 0.16 * (0.55 + 0.45 * Math.cos(ang * 0.6))
    const sinus = Math.exp(-(((Math.PI - absA) / 0.34) ** 2)) * 0.15
    const teeth = 1 + 0.055 * Math.cos(ang * 34)
    const rMax = Math.max(0.02, (body + g0 + g1 + g2 - sinus) * teeth) * len
    ld = rad - rMax
    edge = clamp(rad / Math.max(rMax, 1e-4), 0, 1)
    const rayD = Math.min(absA, Math.abs(absA - 0.72), Math.abs(absA - 1.38)) * rad
    midrib = Math.exp(-((rayD / (0.005 * len * 3.5)) ** 2)) * (1 - edge * 0.6)
    vein = 0.08 * Math.max(0, Math.cos((rad - rayD * 1.4) * (95 / len))) * (1 - edge * 0.5)
  } else {
    let w = (l.width / 2) * Math.sin(Math.PI * tc ** 0.78) ** 0.68
    let gradScale = 1
    if (l.kind === 'oak') {
      const lobe = 0.5 + 0.5 * Math.cos((tc - 0.5) * Math.PI * 2 * 3.5)
      w *= 0.54 + 0.46 * lobe
      gradScale = 0.8
    } else if (l.kind === 'birch') {
      // Deltoid-ovate with crisp serration teeth.
      const shape = Math.sin(Math.PI * tc ** 0.6) ** 0.78
      w = (l.width / 2) * shape * (0.94 + 0.075 * Math.sin(tc * 54))
      gradScale = 0.85
    } else if (l.kind === 'beech') {
      // Elliptic with gentle wavy margin.
      w *= 0.94 + 0.06 * Math.sin(tc * 34)
    } else if (l.kind === 'olive') {
      // Narrow willow-like lance.
      w *= 0.92 * (1 - 0.12 * tc)
    } else if (l.kind === 'fern') {
      w *= 0.58 + 0.42 * Math.abs(Math.sin(tc * 24))
      gradScale = 0.75
    } else if (l.kind === 'scale') {
      w *= 0.85 * (1 - 0.28 * tc)
    }
    ld = Math.max((Math.abs(x) - w) * gradScale, -y, y - len)
    edge = clamp(Math.abs(x) / Math.max(w, 1e-4), 0, 1)
    midrib = Math.exp(-((x / Math.max(l.width * 0.045, 0.004)) ** 2)) * (1 - tc * 0.25)
    const veinFreq = l.kind === 'beech' ? 120 : l.kind === 'oak' ? 75 : 90
    vein =
      l.kind === 'scale' || l.kind === 'olive'
        ? 0
        : 0.07 * Math.max(0, Math.cos((y - Math.abs(x) * 1.35) * veinFreq)) * (1 - edge * 0.5)
  }

  // Leaf surface micro-height: V-fold trough towards edges + midrib ridge + side vein relief.
  const arch = Math.sin(Math.PI * tc) * 0.22
  const fold = (1 - edge) * 0.24
  const h = arch + fold + midrib * 0.22 + vein * 0.55

  // Botanical chlorophyll variation: bright yellow-green midrib/veins, richer lamina, subtle margin shade.
  const baseShade = 0.8 + 0.22 * (1 - edge * 0.85) + 0.05 * tc
  const ribTint = midrib * 0.14 + vein * 0.5
  const cr = l.r * (baseShade + ribTint * 1.12)
  const cg = l.g * (baseShade + ribTint * 1.18)
  const cb = l.b * (baseShade + ribTint * 0.55)
  const rough = clamp(l.rough + midrib * 0.24 + edge * 0.08, 0.2, 0.96)
  const thick = clamp(l.thick + midrib * 0.42 + vein * 0.8 - edge * 0.08, 0.08, 0.95)
  const ao = clamp(l.ao * (0.82 + 0.18 * (1 - edge) + 0.1 * tc), 0.3, 1)
  return { ld, h, cr, cg, cb, rough, thick, ao }
}

/** Populates strokes and leaf primitives for one morphological spray recipe. */
function buildSpray(spray: SprayKey, rand: () => number, strokes: Stroke[], leaves: Leaf[]): void {
  const pushTwig = (ax: number, ay: number, bx: number, by: number, curve: number, r0: number, r1: number, z = 0) => {
    strokes.push({
      ax,
      ay,
      bx,
      by,
      curve,
      r0,
      r1,
      r: 0.54,
      g: 0.45,
      b: 0.34,
      rough: 0.86,
      thick: 0.92,
      ao: 0.62,
      z,
      tiltX: 0,
      tiltY: 0
    })
  }

  if (
    spray === 'broad' ||
    spray === 'oak' ||
    spray === 'maple' ||
    spray === 'birch' ||
    spray === 'beech' ||
    spray === 'olive'
  ) {
    const isOak = spray === 'oak'
    const isMaple = spray === 'maple'
    const isBirch = spray === 'birch'
    const isBeech = spray === 'beech'
    const isOlive = spray === 'olive'

    // Main woody twig + forked lateral sub-shoots.
    pushTwig(0.5, 0.0, 0.5 + (rand() - 0.5) * 0.04, isMaple ? 0.62 : 0.78, (rand() - 0.5) * 0.03, 0.011, 0.0055, 0.1)
    if (!isMaple) {
      pushTwig(0.5, 0.24, 0.32, 0.54, -0.02, 0.007, 0.004, 0.1)
      pushTwig(0.5, 0.38, 0.68, 0.66, 0.02, 0.0065, 0.004, 0.1)
    } else {
      pushTwig(0.5, 0.26, 0.31, 0.44, -0.015, 0.006, 0.0035, 0.1)
      pushTwig(0.5, 0.32, 0.69, 0.48, 0.015, 0.006, 0.0035, 0.1)
    }

    if (isMaple) {
      const clusters: [number, number, number, number, number][] = [
        [0.5, 0.6, 0.02, 0.37, 1.0],
        [0.32, 0.48, -0.64, 0.35, 0.94],
        [0.68, 0.5, 0.62, 0.35, 0.96],
        [0.44, 0.38, -0.34, 0.32, 0.9],
        [0.56, 0.4, 0.36, 0.32, 0.92],
        [0.48, 0.22, -0.96, 0.3, 0.82],
        [0.52, 0.24, 0.92, 0.3, 0.85]
      ]
      for (let k = 0; k < clusters.length; k++) {
        const [ox, oy, ang, len, layerShade] = clusters[k]
        const a = ang + (rand() - 0.5) * 0.15
        const bx = ox + Math.sin(a) * 0.08
        const by = oy + Math.cos(a) * 0.08
        pushTwig(ox, oy, bx, by, 0, 0.0045, 0.003, 0.15)
        const warm = 0.95 + rand() * 0.14
        leaves.push({
          ox: bx,
          oy: by,
          ax: Math.sin(a),
          ay: Math.cos(a),
          length: len * (0.94 + rand() * 0.12),
          width: len,
          r: layerShade * warm,
          g: layerShade * (0.98 + rand() * 0.08),
          b: layerShade * 0.88,
          rough: 0.48,
          thick: 0.24,
          ao: 0.72 + k * 0.05,
          z: 0.25 + k * 0.1,
          tiltX: (rand() - 0.5) * 0.5,
          tiltY: (rand() - 0.5) * 0.45,
          kind: 'maple'
        })
      }
      return
    }

    if (isOak) {
      const count = 8
      for (let k = 0; k < count; k++) {
        const side = k % 2 ? 1 : -1
        const onBranch = k >= 2 && k <= 5
        const t = k / count
        const ox = onBranch ? (side < 0 ? 0.38 : 0.61) : 0.5
        const oy = onBranch ? 0.35 + (k - 2) * 0.075 : 0.12 + t * 0.56
        const angle = side * (0.85 - t * 0.32) + (rand() - 0.5) * 0.24
        const length = 0.32 + (1 - Math.abs(t - 0.55)) * 0.09
        const layer = 0.84 + 0.16 * (k / count)
        leaves.push({
          ox,
          oy,
          ax: Math.sin(angle),
          ay: Math.cos(angle),
          length,
          width: length * 0.56,
          r: layer * (0.96 + rand() * 0.1),
          g: layer * (0.98 + rand() * 0.08),
          b: layer * 0.88,
          rough: 0.52,
          thick: 0.28,
          ao: 0.68 + 0.28 * (k / count),
          z: 0.2 + k * 0.08,
          tiltX: (rand() - 0.5) * 0.55,
          tiltY: (rand() - 0.5) * 0.45,
          kind: 'oak'
        })
      }
      leaves.push({
        ox: 0.5,
        oy: 0.66,
        ax: 0.04,
        ay: 0.999,
        length: 0.31,
        width: 0.18,
        r: 1.03,
        g: 1.04,
        b: 0.9,
        rough: 0.46,
        thick: 0.25,
        ao: 0.96,
        z: 0.95,
        tiltX: 0.12,
        tiltY: 0.18,
        kind: 'oak'
      })
      return
    }

    // Broad, birch, beech, olive: dense multi-shoot botanical clusters.
    const count = isBirch ? 18 : isBeech ? 14 : isOlive ? 18 : 11
    const kind: LeafKind = isBirch ? 'birch' : isBeech ? 'beech' : isOlive ? 'olive' : 'oval'
    for (let k = 0; k < count; k++) {
      const side = k % 2 ? 1 : -1
      const t = k / Math.max(1, count - 1)
      const branch = k % 3 === 1 ? -1 : k % 3 === 2 ? 1 : 0
      const ox = branch === -1 ? 0.5 - 0.16 * t : branch === 1 ? 0.5 + 0.16 * t : 0.5
      const oy = 0.09 + t * 0.68
      const baseAngle = isOlive ? 0.78 : isBirch ? 0.92 : 0.88
      const angle = side * (baseAngle - t * 0.35) + (rand() - 0.5) * 0.35
      const length = isBirch
        ? 0.2 + rand() * 0.08
        : isOlive
          ? 0.27 + rand() * 0.07
          : isBeech
            ? 0.28 + (1 - t * 0.3) * 0.08
            : 0.3 + (1 - t * 0.35) * 0.09
      const width = isOlive ? length * 0.34 : isBirch ? length * 0.72 : length * 0.52
      const bx = ox + Math.sin(angle) * 0.03
      const by = oy + Math.cos(angle) * 0.03
      pushTwig(ox, oy, bx, by, 0, 0.004, 0.0025, 0.12)
      const layer = 0.8 + 0.22 * t
      const warm = 0.94 + rand() * 0.14
      leaves.push({
        ox: bx,
        oy: by,
        ax: Math.sin(angle),
        ay: Math.cos(angle),
        length,
        width,
        r: layer * warm,
        g: layer * (isOlive ? 1.02 : 1.0 + rand() * 0.08),
        b: layer * (isOlive ? 0.96 : 0.86),
        rough: isOlive ? 0.62 : 0.45,
        thick: isBirch ? 0.2 : 0.26,
        ao: 0.65 + 0.32 * t,
        z: 0.2 + k * 0.05,
        tiltX: (rand() - 0.5) * 0.6,
        tiltY: (rand() - 0.5) * 0.5,
        kind
      })
    }
    leaves.push({
      ox: 0.5,
      oy: 0.74,
      ax: 0,
      ay: 1,
      length: isBirch ? 0.22 : 0.25,
      width: isOlive ? 0.07 : isBirch ? 0.15 : 0.13,
      r: 1.02,
      g: 1.03,
      b: 0.9,
      rough: 0.45,
      thick: 0.22,
      ao: 0.95,
      z: 0.99,
      tiltX: 0.1,
      tiltY: 0.15,
      kind
    })
    return
  }

  if (spray === 'acacia') {
    // Bipinnate feathery savanna spray: main rachis + 5 pairs of secondary pinna stalks with delicate leaflets.
    pushTwig(0.5, 0.0, 0.5, 0.88, 0.02, 0.009, 0.004, 0.1)
    const pairs = 5
    for (let p = 0; p < pairs; p++) {
      const t = p / (pairs - 1)
      const py = 0.13 + t * 0.64
      for (const side of [-1, 1]) {
        const ang = side * (0.98 - t * 0.28) + (rand() - 0.5) * 0.12
        const rLen = (0.39 - t * 0.08) * (0.9 + rand() * 0.14)
        const ex = 0.5 + Math.sin(ang) * rLen
        const ey = py + Math.cos(ang) * rLen
        pushTwig(0.5, py, ex, ey, side * 0.02, 0.0045, 0.002, 0.15)
        const leaflets = 11
        for (let l = 1; l <= leaflets; l++) {
          const lt = l / (leaflets + 1)
          const lx = 0.5 + (ex - 0.5) * lt
          const ly = py + (ey - py) * lt
          for (const ls of [-1, 1]) {
            const la = ang + ls * 1.15
            const ll = 0.078 * Math.sin(Math.PI * (0.2 + 0.75 * lt))
            const shade = 0.84 + 0.2 * t + rand() * 0.08
            leaves.push({
              ox: lx,
              oy: ly,
              ax: Math.sin(la),
              ay: Math.cos(la),
              length: ll,
              width: ll * 0.56,
              r: shade * 1.02,
              g: shade,
              b: shade * 0.84,
              rough: 0.55,
              thick: 0.2,
              ao: 0.72 + 0.25 * t,
              z: 0.25 + p * 0.15 + lt * 0.1,
              tiltX: (rand() - 0.5) * 0.5,
              tiltY: (rand() - 0.5) * 0.4,
              kind: 'olive'
            })
          }
        }
      }
    }
    return
  }

  if (spray === 'needle' || spray === 'spruce' || spray === 'pine' || spray === 'redwood') {
    if (spray === 'pine') {
      // Woody pine shoot with 3 lateral twigs and fanned fascicles of long curved needles.
      pushTwig(0.5, 0.0, 0.5, 0.64, 0.015, 0.014, 0.008, 0.1)
      const shoots: [number, number, number, number][] = [
        [0.5, 0.54, 0.5, 0.74],
        [0.5, 0.3, 0.32, 0.56],
        [0.5, 0.34, 0.68, 0.58]
      ]
      for (const [ax, ay, bx, by] of shoots) pushTwig(ax, ay, bx, by, 0, 0.009, 0.006, 0.15)
      const fascicles = 32
      for (let k = 0; k < fascicles; k++) {
        const s = shoots[k % shoots.length]
        const t = 0.15 + 0.85 * ((Math.floor(k / shoots.length) + rand() * 0.5) / (fascicles / shoots.length))
        const ox = s[0] + (s[2] - s[0]) * Math.min(1, t)
        const oy = s[1] + (s[3] - s[1]) * Math.min(1, t)
        const baseAng = Math.atan2(s[2] - s[0], s[3] - s[1])
        const side = k % 2 ? 1 : -1
        for (let n = 0; n < 4; n++) {
          const ang = baseAng + side * (0.3 + n * 0.24) + (rand() - 0.5) * 0.2
          const len = 0.27 + rand() * 0.14
          const layer = 0.76 + 0.28 * Math.min(1, t) + rand() * 0.08
          strokes.push({
            ax: ox,
            ay: oy,
            bx: ox + Math.sin(ang) * len,
            by: oy + Math.cos(ang) * len,
            curve: side * (0.018 + rand() * 0.025),
            r0: 0.009,
            r1: 0.005,
            r: layer * 0.94,
            g: layer * 1.02,
            b: layer * 0.82,
            rough: 0.42,
            thick: 0.32,
            ao: 0.65 + 0.3 * Math.min(1, t),
            z: 0.25 + t * 0.6 + n * 0.03,
            tiltX: side * 0.45,
            tiltY: 0.2
          })
        }
      }
      return
    }

    if (spray === 'redwood') {
      // Feathery flattened cedar/redwood bough spray: main axis + 4 pairs of flat lateral sprays with imbricated scales.
      pushTwig(0.5, 0.0, 0.5, 0.94, 0.01, 0.011, 0.004, 0.1)
      const subBranches: [number, number, number, number][] = [[0.5, 0.08, 0.5, 0.94]]
      for (let p = 0; p < 4; p++) {
        const py = 0.13 + p * 0.18
        for (const side of [-1, 1]) {
          const ex = 0.5 + side * (0.38 - p * 0.065)
          const ey = py + 0.24 - p * 0.025
          pushTwig(0.5, py, ex, ey, side * 0.015, 0.0065, 0.003, 0.12)
          subBranches.push([0.5, py, ex, ey])
        }
      }
      for (let b = 0; b < subBranches.length; b++) {
        const [ax, ay, bx, by] = subBranches[b]
        const dirAng = Math.atan2(bx - ax, by - ay)
        const steps = b === 0 ? 22 : 14
        for (let k = 0; k < steps; k++) {
          const t = (k + 0.5) / steps
          const ox = ax + (bx - ax) * t
          const oy = ay + (by - ay) * t
          for (const side of [-1, 1]) {
            const ang = dirAng + side * (0.56 + (rand() - 0.5) * 0.14)
            const len = (b === 0 ? 0.125 : 0.105) * (1 - 0.3 * t) * (0.88 + rand() * 0.25)
            const shade = 0.78 + 0.24 * t + (b === 0 ? 0.05 : 0)
            leaves.push({
              ox,
              oy,
              ax: Math.sin(ang),
              ay: Math.cos(ang),
              length: len,
              width: len * 0.42,
              r: shade * 0.94,
              g: shade * 1.02,
              b: shade * 0.85,
              rough: 0.48,
              thick: 0.32,
              ao: 0.68 + 0.28 * t,
              z: 0.2 + t * 0.5 + (b === 0 ? 0.15 : 0),
              tiltX: side * 0.35,
              tiltY: 0.15,
              kind: 'scale'
            })
          }
        }
      }
      return
    }

    // Spruce / Fir / generic layered conifer bough: forked shoots + dense layered curved needles.
    pushTwig(0.5, 0.0, 0.5, 0.94, 0.01, 0.013, 0.005, 0.1)
    const shoots: [number, number, number, number][] = [[0.5, 0.04, 0.5, 0.94]]
    for (let p = 0; p < 3; p++) {
      const py = 0.16 + p * 0.22
      for (const side of [-1, 1]) {
        const reach = 0.35 - p * 0.075
        const ex = 0.5 + side * reach
        const ey = py + 0.22 - p * 0.02
        pushTwig(0.5, py, ex, ey, side * 0.015, 0.008, 0.004, 0.12)
        shoots.push([0.5, py, ex, ey])
      }
    }
    for (let s = 0; s < shoots.length; s++) {
      const [ax, ay, bx, by] = shoots[s]
      const baseAng = Math.atan2(bx - ax, by - ay)
      const needlesPerSide = s === 0 ? 22 : 13
      for (let k = 0; k < needlesPerSide; k++) {
        const t = k / needlesPerSide
        const ox = ax + (bx - ax) * t
        const oy = ay + (by - ay) * t
        for (const side of [-1, 1]) {
          const ang = baseAng + side * (0.52 + rand() * 0.36)
          const len = (s === 0 ? 0.17 : 0.13) * (1 - 0.35 * t) * (0.85 + rand() * 0.3)
          const layer = 0.74 + 0.28 * t + (s === 0 ? 0.06 : 0) + rand() * 0.08
          strokes.push({
            ax: ox,
            ay: oy,
            bx: ox + Math.sin(ang) * len,
            by: oy + Math.cos(ang) * len,
            curve: side * 0.008,
            r0: 0.011,
            r1: 0.006,
            r: layer * 0.92,
            g: layer * 1.02,
            b: layer * 0.86,
            rough: 0.45,
            thick: 0.36,
            ao: 0.62 + 0.34 * t,
            z: 0.2 + t * 0.55 + (s === 0 ? 0.12 : 0),
            tiltX: side * 0.4,
            tiltY: 0.2
          })
        }
      }
    }
    return
  }

  if (spray === 'palm' || spray === 'fern') {
    const fern = spray === 'fern'
    pushTwig(0.5, 0.0, 0.5, 0.98, 0.01, 0.012, 0.004, 0.15)
    const count = fern ? 26 : 36
    for (let k = 0; k < count; k++) {
      const y = 0.03 + (k / count) * 0.94
      const env = Math.sin(Math.PI * Math.min(1, y * (fern ? 1 : 0.92) + (fern ? 0 : 0.06))) ** (fern ? 0.9 : 0.55)
      for (const side of [-1, 1]) {
        const reach = 0.46 * env * (0.9 + rand() * 0.1)
        if (reach < 0.03) continue
        if (fern) {
          leaves.push({
            ox: 0.5,
            oy: y,
            ax: side * Math.cos(0.25),
            ay: Math.sin(0.25),
            length: reach,
            width: 0.052,
            r: 0.86 + rand() * 0.16,
            g: 0.9 + rand() * 0.15,
            b: 0.78 + rand() * 0.12,
            rough: 0.5,
            thick: 0.22,
            ao: 0.72 + 0.25 * (y / 0.95),
            z: 0.3 + y * 0.4,
            tiltX: side * 0.25,
            tiltY: 0.15,
            kind: 'fern'
          })
        } else {
          const shade = 0.82 + rand() * 0.22
          strokes.push({
            ax: 0.5,
            ay: y,
            bx: 0.5 + side * reach,
            by: y + 0.075,
            curve: side * -0.015,
            r0: 0.012,
            r1: 0.005,
            r: shade * 0.95,
            g: shade * 1.02,
            b: shade * 0.86,
            rough: 0.42,
            thick: 0.3,
            ao: 0.75 + 0.22 * env,
            z: 0.3 + y * 0.4,
            tiltX: side * 0.35,
            tiltY: 0.2
          })
        }
      }
    }
  }
}

/**
 * Flood-fills RGB, normal, and surface bytes from interior seeds (`seedMask[i] === 1`) outward across all
 * border/transparent pixels in `O(size^2)` using an 8-neighbor BFS queue. Alpha (`data[i * 4 + 3]`) is preserved.
 */
function dilateOutside(
  size: number,
  seedMask: Uint8Array,
  data: Uint8Array,
  normalData: Uint8Array,
  surfaceData: Uint8Array
): void {
  const total = size * size
  const visited = new Uint8Array(total)
  const queue = new Int32Array(total)
  let head = 0
  let tail = 0
  for (let i = 0; i < total; i++) {
    if (seedMask[i]) {
      visited[i] = 1
      queue[tail++] = i
    }
  }
  if (tail === 0) return

  const dirs = [-1, 1, -size, size, -size - 1, -size + 1, size - 1, size + 1]
  while (head < tail) {
    const idx = queue[head++]
    const x = idx % size
    const src = idx * 4
    for (let d = 0; d < 8; d++) {
      const next = idx + dirs[d]
      if (next < 0 || next >= total || visited[next]) continue
      const nx = next % size
      if (Math.abs(nx - x) > 1) continue
      visited[next] = 1
      const dst = next * 4
      data[dst] = data[src]
      data[dst + 1] = data[src + 1]
      data[dst + 2] = data[src + 2]
      normalData[dst] = normalData[src]
      normalData[dst + 1] = normalData[src + 1]
      normalData[dst + 2] = normalData[src + 2]
      surfaceData[dst] = surfaceData[src]
      surfaceData[dst + 1] = surfaceData[src + 1]
      surfaceData[dst + 2] = surfaceData[src + 2]
      queue[tail++] = next
    }
  }
}

/**
 * Draws a leaf card for `shape` (optionally refined by species `style`) into `512×512` RGBA buffers, along with
 * companion tangent-space normal and surface (roughness, thickness, ridge/AO) maps. Shapes are evaluated as signed
 * distance fields with an anti-aliased edge ramp and clean RGB dilation into `alpha === 0` padding so mipmaps and
 * alpha-to-coverage stay crisp with zero border halos.
 */
export function drawLeafImage(shape: LeafShape | LeafStyle, size = 512, style?: LeafStyle): LeafImage {
  const spray = resolveSpray(shape, style)
  const total = size * size
  const data = new Uint8Array(total * 4)
  const normalData = new Uint8Array(total * 4)
  const surfaceData = new Uint8Array(total * 4)
  const rand = mulberry32(0x1eaf + spray.length * 131 + spray.charCodeAt(0) * 17)
  const px = 1 / size
  const ramp = 1.45 * px
  const strokes: Stroke[] = []
  const leaves: Leaf[] = []
  buildSpray(spray, rand, strokes, leaves)

  const distBuf = new Float32Array(total).fill(Infinity)
  const zBuf = new Float32Array(total).fill(-1)
  const rBuf = new Float32Array(total)
  const gBuf = new Float32Array(total)
  const bBuf = new Float32Array(total)
  const hBuf = new Float32Array(total)
  const txBuf = new Float32Array(total)
  const tyBuf = new Float32Array(total)
  const roughBuf = new Float32Array(total).fill(0.55)
  const thickBuf = new Float32Array(total).fill(0.28)
  const aoBuf = new Float32Array(total).fill(0.85)

  if (spray === 'blade') {
    for (let j = 0; j < size; j++) {
      const v = (j + 0.5) * px
      const half = 0.46 * Math.sqrt(Math.max(0, 1 - v * v)) * (1 - v) ** 0.25
      for (let i = 0; i < size; i++) {
        const u = (i + 0.5) * px
        const idx = j * size + i
        const dx = u - 0.5
        const d = Math.max(Math.abs(dx) - half, -v)
        distBuf[idx] = d
        const edge = clamp(Math.abs(dx) / Math.max(half, 1e-3), 0, 1)
        const keel = Math.exp(-((dx / 0.03) ** 2))
        const stria = 0.03 * Math.cos(dx * 160)
        const shade = 0.8 + 0.2 * (1 - edge) - keel * 0.08 + stria
        rBuf[idx] = shade
        gBuf[idx] = shade * 1.02
        bBuf[idx] = shade * 0.9
        hBuf[idx] = (1 - edge) * 0.26 + keel * 0.16 + stria * 0.6
        txBuf[idx] = -Math.sign(dx) * 0.22 * edge
        tyBuf[idx] = 0.08
        roughBuf[idx] = 0.46 + keel * 0.15
        thickBuf[idx] = 0.22 + keel * 0.45
        aoBuf[idx] = 0.85 + 0.15 * v
      }
    }
  } else {
    const padPx = Math.ceil(ramp * size) + 2
    const writePixel = (
      idx: number,
      d: number,
      z: number,
      r: number,
      g: number,
      b: number,
      h: number,
      tx: number,
      ty: number,
      rough: number,
      thick: number,
      ao: number
    ) => {
      const prevD = distBuf[idx]
      const inside = d <= 0
      const wasInside = prevD <= 0
      const winsAppearance = inside ? !wasInside || z >= zBuf[idx] : !wasInside && d < prevD
      if (d < prevD) distBuf[idx] = d
      if (winsAppearance) {
        zBuf[idx] = z
        rBuf[idx] = r
        gBuf[idx] = g
        bBuf[idx] = b
        hBuf[idx] = h
        txBuf[idx] = tx
        tyBuf[idx] = ty
        roughBuf[idx] = rough
        thickBuf[idx] = thick
        aoBuf[idx] = ao
      }
    }

    for (const s of strokes) {
      const maxR = Math.max(s.r0, s.r1) + Math.abs(s.curve)
      const i0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - maxR) * size) - padPx)
      const i1 = Math.min(size - 1, Math.ceil((Math.max(s.ax, s.bx) + maxR) * size) + padPx)
      const j0 = Math.max(0, Math.floor((Math.min(s.ay, s.by) - maxR) * size) - padPx)
      const j1 = Math.min(size - 1, Math.ceil((Math.max(s.ay, s.by) + maxR) * size) + padPx)
      for (let j = j0; j <= j1; j++) {
        const v = (j + 0.5) * px
        for (let i = i0; i <= i1; i++) {
          const u = (i + 0.5) * px
          const [sd, along, sideNorm] = curvedCapsule(u, v, s.ax, s.ay, s.bx, s.by, s.curve, s.r0, s.r1)
          const idx = j * size + i
          if (sd > ramp && sd >= distBuf[idx]) continue
          const cyl = Math.sqrt(Math.max(0, 1 - clamp(sideNorm, -1, 1) ** 2))
          const shade = 0.8 + 0.24 * Math.min(1, along)
          const tx = s.tiltX + clamp(sideNorm, -1, 1) * 0.45
          writePixel(
            idx,
            sd,
            s.z,
            s.r * shade,
            s.g * shade,
            s.b * shade,
            cyl * 0.3,
            tx,
            s.tiltY,
            s.rough,
            s.thick,
            s.ao * (0.85 + 0.15 * along)
          )
        }
      }
    }

    for (const l of leaves) {
      let minU: number
      let maxU: number
      let minV: number
      let maxV: number
      if (l.kind === 'maple') {
        const rad = l.length * 0.95
        minU = Math.min(l.ox, l.ox + l.ax * l.length) - rad
        maxU = Math.max(l.ox, l.ox + l.ax * l.length) + rad
        minV = Math.min(l.oy, l.oy + l.ay * l.length) - rad * 0.45
        maxV = Math.max(l.oy, l.oy + l.ay * l.length) + rad
      } else {
        const hw = l.width * 0.56
        const pxX = Math.abs(l.ay) * hw
        const pxY = Math.abs(l.ax) * hw
        minU = Math.min(l.ox, l.ox + l.ax * l.length) - pxX
        maxU = Math.max(l.ox, l.ox + l.ax * l.length) + pxX
        minV = Math.min(l.oy, l.oy + l.ay * l.length) - pxY
        maxV = Math.max(l.oy, l.oy + l.ay * l.length) + pxY
      }
      const i0 = Math.max(0, Math.floor(minU * size) - padPx)
      const i1 = Math.min(size - 1, Math.ceil(maxU * size) + padPx)
      const j0 = Math.max(0, Math.floor(minV * size) - padPx)
      const j1 = Math.min(size - 1, Math.ceil(maxV * size) + padPx)
      for (let j = j0; j <= j1; j++) {
        const v = (j + 0.5) * px
        const ry = v - l.oy
        for (let i = i0; i <= i1; i++) {
          const u = (i + 0.5) * px
          const rx = u - l.ox
          const y = rx * l.ax + ry * l.ay
          const x = rx * l.ay - ry * l.ax
          const res = evalLeafBlade(x, y, l)
          if (!res) continue
          const idx = j * size + i
          if (res.ld > ramp && res.ld >= distBuf[idx]) continue
          writePixel(idx, res.ld, l.z, res.cr, res.cg, res.cb, res.h, l.tiltX, l.tiltY, res.rough, res.thick, res.ao)
        }
      }
    }
  }

  // Convert height field + macro tilt into tangent-space normals and pack RGBA8 textures.
  const seedMask = new Uint8Array(total)
  const fallbackMask = new Uint8Array(total)
  const bumpGain = size * 0.08
  let seedCount = 0
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const idx = j * size + i
      const d = distBuf[idx]
      const a = clamp(0.5 - d / ramp, 0, 1)
      const o = idx * 4
      const alphaByte = Math.round(a * 255)
      data[o] = Math.round(clamp(rBuf[idx], 0, 1) * 255)
      data[o + 1] = Math.round(clamp(gBuf[idx], 0, 1) * 255)
      data[o + 2] = Math.round(clamp(bBuf[idx], 0, 1) * 255)
      data[o + 3] = alphaByte

      const h0 = hBuf[idx]
      const hl = i > 0 && distBuf[idx - 1] <= 0 ? hBuf[idx - 1] : h0
      const hr = i + 1 < size && distBuf[idx + 1] <= 0 ? hBuf[idx + 1] : h0
      const hd = j > 0 && distBuf[idx - size] <= 0 ? hBuf[idx - size] : h0
      const hu = j + 1 < size && distBuf[idx + size] <= 0 ? hBuf[idx + size] : h0
      const nx = txBuf[idx] - (hr - hl) * bumpGain
      const ny = tyBuf[idx] - (hu - hd) * bumpGain
      const nl = Math.hypot(nx, ny, 1)
      normalData[o] = Math.round(((nx / nl) * 0.5 + 0.5) * 255)
      normalData[o + 1] = Math.round(((ny / nl) * 0.5 + 0.5) * 255)
      normalData[o + 2] = Math.round(((1 / nl) * 0.5 + 0.5) * 255)
      normalData[o + 3] = 255

      surfaceData[o] = Math.round(clamp(roughBuf[idx], 0, 1) * 255)
      surfaceData[o + 1] = Math.round(clamp(thickBuf[idx], 0, 1) * 255)
      surfaceData[o + 2] = Math.round(clamp(aoBuf[idx], 0, 1) * 255)
      surfaceData[o + 3] = 255

      if (alphaByte >= 144) {
        seedMask[idx] = 1
        seedCount++
      }
      if (alphaByte > 0) fallbackMask[idx] = 1
    }
  }

  // Dilate pure leaf interior RGB, normals, and surface bytes cleanly outward across edges and alpha === 0 padding.
  dilateOutside(size, seedCount > 0 ? seedMask : fallbackMask, data, normalData, surfaceData)
  return { data, normalData, surfaceData, size }
}
