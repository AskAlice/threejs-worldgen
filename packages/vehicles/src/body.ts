// Smooth lofted car bodies: a lower body (bonnet, flanks, boot, bumpers with wheel arches cut out of
// it) and a glasshouse (windscreen, side and rear glass with roof and pillars painted onto it), both
// lofted through superellipse cross-sections along the length and smooth-shaded, plus helpers that put
// lamps, grilles and trim onto the surface. Shared by the car lookalikes, pickups and truck cabs.
import type { MeshBuilder, Paint, Vec3 } from './mesh.ts'
import {
  AMBER_LENS,
  BODY,
  CAR_GLASS,
  CHROME,
  DARK,
  GLASS,
  HEAD_LENS,
  INTERIOR,
  PLATE_WHITE,
  PLASTIC,
  SEAT_DARK,
  TAIL_LENS,
  TRIM,
  curve
} from './kit.ts'

/** A lofted body, in metres; profile keys are `[u, value]` with u = 0 at the rear bumper, 1 at the front. */
export interface BodyProfile {
  /** Length, width (no mirrors), height. */
  L: number
  W: number
  H: number
  /** Wheel centres along z (vehicle space) and tyre radius: arches are cut around them. */
  axles: number[]
  r: number
  /** Arch radius / tyre radius. */
  arch?: number
  /** Top line of the lower body (bonnet, waist, boot), metres. */
  belt: [number, number][]
  /** Bottom line (bumpers, sills), metres. */
  bottom: [number, number][]
  /** Half width / (W / 2). */
  plan: [number, number][]
  /** Where the flanks are widest, 0 (bottom) … 1 (top). Default 0.45. */
  split?: number
  /** Superellipse exponents of the lower body above and below its widest line (2 round … 8 boxy). */
  eTop?: number
  eBot?: number
  /** Taper of the flanks towards the top and the bottom (0 = none). */
  tuck?: [top: number, bottom: number]
  /** Corner radii of the rear and front ends, metres. */
  fillet?: [rear: number, front: number]
  /** Glasshouse top line from the rear glass base to the windscreen base; omit for none. */
  roof?: [number, number][]
  /** Glasshouse half width at its base / lower-body half width. Default 0.92. */
  glassW?: number
  /** Glasshouse half width at the roof / at its base (tumblehome). Default 0.74. */
  topW?: number
  /** Glasshouse squareness. Default 2.6. */
  eGlass?: number
  /** u range of the painted roof panel (outside it the top is windscreen or rear glass). */
  roofSpan?: [number, number]
  /** u of B pillars (and further door pillars). */
  pillars?: number[]
  /** Side glass ends at this u (behind it, the C pillar is painted). */
  cPillar?: number
  /** Side glass starts at this u (in front of it, a painted A pillar root, e.g. a fixed quarter panel). */
  aPillar?: number
  /** Paints. */
  paint?: Paint
  roofPaint?: Paint
  pillarPaint?: Paint
  /** u range of an open cockpit: the top of the lower body there is interior. */
  cockpit?: [number, number]
  interior?: Paint
  /** Number of seat rows inside a closed glasshouse (0 = none, 1 = front only/van, 2 = front + rear). Default 2. */
  seatRows?: 0 | 1 | 2
}

/** A built body: the profile functions, for placing details on it. */
export interface Body {
  /** z of a u. */
  z(u: number): number
  /** Lower-body cross-section at z. */
  section(z: number): { w: number; top: number; low: number; mid: number; cut: number }
  /** Half width of the lower body at z and height y (−1 outside it). */
  half(z: number, y: number): number
  /** Lower body top at z. */
  top(z: number): number
  /** Roof line at z (lower-body top outside the glasshouse). */
  roof(z: number): number
  /**
   * The body surface at (x, y) seen from the front (`dir` 1) or rear (−1): its z and the outward
   * normal's yaw. Null if (x, y) misses the body.
   */
  end(x: number, y: number, dir: 1 | -1): { z: number; yaw: number } | null
}

const RING = 32

/** Points of a body cross-section ring at z (see {@link BodyProfile}). */
function ring(
  z: number,
  w: number,
  top: number,
  low: number,
  mid: number,
  cut: number,
  eT: number,
  eB: number,
  tT: number,
  tB: number
): Vec3[] {
  const half = (y: number) => {
    const up = y >= mid
    const yn = Math.min(1, up ? (y - mid) / Math.max(1e-6, top - mid) : (mid - y) / Math.max(1e-6, mid - low))
    const e = up ? eT : eB
    return w * (1 - yn ** e) ** (1 / e) * (1 - (up ? tT : tB) * yn * yn)
  }
  const pts: Vec3[] = []
  for (let j = 0; j < RING; j++) {
    const a = (j / RING) * Math.PI * 2,
      c = Math.cos(a),
      s = Math.sin(a)
    const up = s >= 0,
      e = up ? eT : eB,
      p = 2 / e
    const yn = Math.sign(s) * Math.abs(s) ** p
    let y = mid + yn * (up ? top - mid : mid - low)
    let x = w * Math.sign(c) * Math.abs(c) ** p * (1 - (up ? tT : tB) * yn * yn)
    if (y < cut) {
      y = cut
      x = Math.sign(x) * Math.min(Math.abs(x), half(cut))
    }
    pts.push([x, y, z])
  }
  return pts
}

/** Sorted, de-duplicated stations along z. */
function stations(z0: number, z1: number, step: number, extra: number[]): number[] {
  const out: number[] = []
  for (let z = z0; z < z1; z += step) out.push(z)
  out.push(z1, ...extra.filter((z) => z > z0 && z < z1))
  out.sort((a, b) => a - b)
  return out.filter((z, i) => i === 0 || z - out[i - 1] > 0.004)
}

/** Lofts a {@link BodyProfile} into `m` and returns its profile functions. */
export function loftBody(m: MeshBuilder, P: BodyProfile): Body {
  const { L, W, r } = P
  const belt = curve(P.belt),
    bottom = curve(P.bottom),
    plan = curve(P.plan)
  const roofLine = P.roof ? curve(P.roof) : null
  const eT = P.eTop ?? 3.2,
    eB = P.eBot ?? 6,
    [tT, tB] = P.tuck ?? [0.06, 0.12],
    split = P.split ?? 0.45
  const [fr, ff] = P.fillet ?? [0.15, 0.15]
  const R = r * (P.arch ?? 1.14) + 0.02
  const uOf = (z: number) => z / L + 0.5
  const zOf = (u: number) => (u - 0.5) * L
  const shrink = (z: number) => {
    const df = L / 2 - z,
      dr = z + L / 2
    let k = 0
    if (df < ff) {
      const t = 1 - df / ff
      k = Math.max(k, ff * (1 - Math.sqrt(Math.max(0, 1 - t * t))))
    }
    if (dr < fr) {
      const t = 1 - dr / fr
      k = Math.max(k, fr * (1 - Math.sqrt(Math.max(0, 1 - t * t))))
    }
    return k
  }
  const archAt = (z: number) => {
    let y = -Infinity
    for (const zc of P.axles) {
      const d = Math.abs(z - zc)
      if (d < R) y = Math.max(y, r + Math.sqrt(R * R - d * d))
    }
    return y
  }
  const section = (z: number) => {
    const u = uOf(z),
      k = shrink(z)
    const w = Math.max(0.05, (W / 2) * plan(u) - k)
    const top = belt(u) - k * 0.3
    const sill = Math.min(top - 0.05, bottom(u) + k * 0.45)
    // The widest line stays above the arches, and over an arch the flank rolls under to the arch line
    // (the ring is squashed, not clipped), so the grid never shears and the arch lip shades cleanly.
    const mid = Math.min(top - 0.04, Math.max(sill + (top - sill) * split, P.axles.length ? r + R + 0.03 : -Infinity))
    const arch = archAt(z)
    const low = Math.min(mid - 0.02, Math.max(sill, arch))
    return { w, top, low, mid, cut: arch > sill ? low : -Infinity }
  }
  const half = (z: number, y: number) => {
    const s = section(z)
    if (y > s.top || y < Math.max(s.low, s.cut)) return -1
    const up = y >= s.mid
    const yn = Math.min(
      1,
      up ? (y - s.mid) / Math.max(1e-6, s.top - s.mid) : (s.mid - y) / Math.max(1e-6, s.mid - s.low)
    )
    const e = up ? eT : eB
    return s.w * (1 - yn ** e) ** (1 / e) * (1 - (up ? tT : tB) * yn * yn)
  }

  // Lower body: dense stations at the rounded ends, the arch edges and the pillars.
  const extra: number[] = []
  for (let k = 0; k <= 8; k++) {
    const a = ((k / 8) * Math.PI) / 2
    extra.push(L / 2 - ff + ff * Math.sin(a), -L / 2 + fr - fr * Math.sin(a))
  }
  // Arches: dense round the curve, and a clean step at each edge.
  for (const zc of P.axles) {
    for (let k = -12; k <= 12; k++) extra.push(zc + R * Math.sin(((k / 12) * Math.PI) / 2))
    for (const d of [-R - 0.002, -R + 0.002, R - 0.002, R + 0.002]) extra.push(zc + d)
  }
  const zs = stations(-L / 2, L / 2, 0.07, extra)
  const secs = zs.map(section)
  const rows = zs.map((z, i) => {
    const s = secs[i]
    return ring(z, s.w, s.top, s.low, s.mid, -Infinity, eT, eB, tT, tB)
  })
  const paintBody = P.paint ?? BODY
  const cockpit = P.cockpit
  const glassSpan: [number, number] | null =
    P.roof && P.roof.length >= 2 ? [P.roof[0][0] + 0.015, P.roof[P.roof.length - 1][0] - 0.015] : null
  m.surface(
    rows,
    (i, j) => {
      const a = rows[i][j],
        b = rows[i + 1][(j + 1) % RING]
      const z = (a[2] + b[2]) / 2,
        x = Math.abs(a[0] + b[0]) / 2
      const sMid = Math.sin(((j + 0.5) / RING) * Math.PI * 2)
      const sec = section(z)
      if (sMid < -0.45 && (secs[i].cut > -Infinity || secs[i + 1].cut > -Infinity)) return PLASTIC // arch liner
      if (sMid < -0.85) return DARK // underbody
      if (cockpit && sMid > 0.3 && x < sec.w * 0.84) {
        const u = uOf(z)
        if (u > cockpit[0] && u < cockpit[1]) return P.interior ?? DARK
      }
      if (glassSpan && sMid > 0.45 && x < sec.w * 0.84) {
        const u = uOf(z)
        if (u > glassSpan[0] && u < glassSpan[1]) return P.interior ?? INTERIOR
      }
      return paintBody
    },
    true,
    [paintBody, paintBody]
  )
  // Wheel wells: the inner walls behind the arches, kept under the bonnet and boot lid and above the sill.
  for (const zc of P.axles) {
    const top = Math.min(r + R, Math.min(section(zc - R).top, section(zc + R).top, section(zc).top) - 0.08)
    const floor = Math.max(r * 0.45, bottom(uOf(zc)) + 0.01)
    if (top > floor + 0.04) m.box([0, (floor + top) / 2, zc], [W * 0.62, top - floor, R * 2], PLASTIC)
  }

  // Glasshouse.
  if (P.roof && roofLine) {
    const u0 = P.roof[0][0],
      u3 = P.roof[P.roof.length - 1][0]
    const span = P.roofSpan ?? [u0, u3]
    const gx: number[] = [...span, ...(P.pillars ?? []).flatMap((u) => [u - 0.012, u + 0.012])]
    if (P.cPillar !== undefined) gx.push(P.cPillar)
    if (P.aPillar !== undefined) gx.push(P.aPillar)
    for (const [u] of P.roof) gx.push(u)
    const gz = stations(zOf(u0), zOf(u3), 0.045, gx.map(zOf))
    const glassW = P.glassW ?? 0.92,
      topW = P.topW ?? 0.74,
      eG = P.eGlass ?? 2.6
    const grows = gz.map((z) => {
      const u = uOf(z),
        s = section(z),
        w = (W / 2) * plan(u) * glassW
      // Sit the base below the shoulders under the glass's own edge, so no edge shows above the bonnet.
      const xn = Math.min(0.999, w / Math.max(1e-6, s.w))
      const shoulder = s.mid + (s.top - s.mid) * (1 - xn ** eT) ** (1 / eT)
      const base = Math.min(belt(u) - 0.07, shoulder - 0.03)
      return ring(z, w, Math.max(base + 0.002, roofLine(u)), base, base, -Infinity, eG, 8, 1 - topW, 0)
    })
    const roofPaint = P.roofPaint ?? paintBody,
      pillar = P.pillarPaint ?? paintBody
    m.surface(
      grows,
      (i, j) => {
        const u = uOf((grows[i][0][2] + grows[i + 1][0][2]) / 2)
        const s = Math.sin(((j + 0.5) / RING) * Math.PI * 2)
        if (s < 0) return DARK
        const inRoof = u > span[0] && u < span[1]
        if (s >= 0.7) return inRoof ? roofPaint : CAR_GLASS
        if (s >= 0.55) return inRoof || u < span[0] || (P.cPillar !== undefined && u < P.cPillar) ? roofPaint : pillar
        if (P.cPillar !== undefined && u < P.cPillar) return roofPaint
        if (P.aPillar !== undefined && u > P.aPillar) return roofPaint
        if ((P.pillars ?? []).some((p) => Math.abs(u - p) < 0.012)) return pillar
        if (s < 0.08) return TRIM
        return CAR_GLASS
      },
      true,
      [DARK, DARK]
    )

    // Simple cabin interior visible through transmissive glass: dash, steering wheel, seats, headrests, console, mirror.
    const seatRows = P.seatRows ?? (P.cockpit ? 0 : 2)
    if (seatRows > 0 && u3 - u0 > 0.16) {
      const innerHalf = (u: number) => (W / 2) * plan(u) * glassW * topW * 0.84
      const headH = (u: number) => roofLine(u) - belt(u)
      const dashU = u3 - Math.min(0.06, (u3 - u0) * 0.14)
      const dashZ = zOf(dashU)
      const dashY = belt(dashU)
      const dashHW = Math.max(0.28, innerHalf(dashU))
      if (headH(dashU) > 0.12) {
        // Dashboard + instrument binnacle.
        m.rounded([0, dashY + 0.03, dashZ], [dashHW * 1.9, 0.15, 0.26], INTERIOR, 3.5, 14, 6)
        const drvX = -dashHW * 0.46
        m.rounded([drvX, dashY + 0.11, dashZ + 0.02], [0.36, 0.09, 0.18], DARK, 3, 12, 4)
        // Steering wheel and column.
        const swZ = dashZ - 0.18
        const swY = Math.min(dashY + 0.18, roofLine(uOf(swZ)) - 0.16)
        if (swY > dashY + 0.04) {
          m.group([drvX, swY, swZ], [0.32, 0, 0], () => {
            m.lathe(
              'z',
              [0, 0, 0],
              [
                [0.165, -0.016],
                [0.165, 0.016],
                [0.135, 0.016],
                [0.135, -0.016]
              ],
              DARK,
              18
            )
            m.rounded([0, 0, 0.01], [0.1, 0.09, 0.04], INTERIOR, 3, 10, 4)
          })
          m.beam([drvX, swY, swZ + 0.02], [drvX, dashY + 0.04, dashZ + 0.04], 0.04, DARK)
        }
        // Center console.
        const frontU = Math.max(u0 + 0.08, span[1] - (span[1] - span[0]) * 0.28)
        m.rounded(
          [0, dashY + 0.01, (dashZ + zOf(frontU)) / 2],
          [0.22, 0.14, Math.abs(dashZ - zOf(frontU)) + 0.2],
          INTERIOR,
          4,
          10,
          4
        )
        // Front bucket seats (cushion + reclined backrest + headrest).
        const seatU = Math.min(dashU - 0.09, frontU)
        const seatZ = zOf(seatU)
        const seatHW = Math.max(0.28, innerHalf(seatU))
        const seatTop = Math.min(belt(seatU) + 0.36, roofLine(seatU) - 0.12)
        const seatY = belt(seatU)
        if (seatTop - seatY > 0.12) {
          const seatPaint = P.interior ?? SEAT_DARK
          const sx = Math.min(seatHW * 0.5, 0.42)
          const sw = Math.min(seatHW * 0.78, 0.46)
          const backH = Math.max(0.18, (seatTop - seatY) * 0.78)
          for (const side of [-1, 1]) {
            m.rounded([side * sx, seatY + 0.02, seatZ + 0.12], [sw, 0.12, 0.42], seatPaint, 3.5, 12, 5)
            m.group([side * sx, seatY + backH * 0.52, seatZ - 0.08], [-0.22, 0, 0], () =>
              m.rounded([0, 0, 0], [sw * 0.96, backH, 0.12], seatPaint, 3.5, 12, 5)
            )
            const hrY = Math.min(seatTop + 0.02, roofLine(seatU) - 0.08)
            if (hrY > seatY + backH * 0.85)
              m.rounded([side * sx, hrY, seatZ - 0.13], [sw * 0.48, 0.13, 0.09], seatPaint, 3, 10, 4)
          }
        }
        // Rear bench seat (when cabin is long enough and 2 rows requested).
        const rearU = span[0] + (span[1] - span[0]) * 0.25
        if (seatRows >= 2 && seatU - rearU > 0.13 && rearU > u0 + 0.05) {
          const rz = zOf(rearU)
          const rHW = Math.max(0.26, innerHalf(rearU))
          const rTop = Math.min(belt(rearU) + 0.34, roofLine(rearU) - 0.12)
          const rY = belt(rearU)
          if (rTop - rY > 0.12) {
            const seatPaint = P.interior ?? SEAT_DARK
            const backH = Math.max(0.16, (rTop - rY) * 0.76)
            m.rounded([0, rY + 0.02, rz + 0.1], [rHW * 1.85, 0.12, 0.4], seatPaint, 4, 12, 5)
            m.group([0, rY + backH * 0.5, rz - 0.08], [-0.2, 0, 0], () =>
              m.rounded([0, 0, 0], [rHW * 1.8, backH, 0.12], seatPaint, 4, 12, 5)
            )
            const hrY = Math.min(rTop + 0.02, roofLine(rearU) - 0.08)
            for (const side of [-1, 1])
              if (hrY > rY + backH * 0.85)
                m.rounded([side * rHW * 0.52, hrY, rz - 0.12], [0.22, 0.12, 0.08], seatPaint, 3, 10, 4)
          }
        } else if (seatRows === 1 && seatU - u0 > 0.08) {
          // Cargo van / single-cab bulkhead partition behind the front seats.
          const bz = seatZ - 0.26
          const bu = uOf(bz)
          const bHW = Math.max(0.3, innerHalf(bu))
          const bH = Math.max(0.2, roofLine(bu) - belt(bu) - 0.08)
          m.rounded([0, belt(bu) + bH / 2, bz], [bHW * 1.9, bH, 0.06], INTERIOR, 6, 10, 4)
        }
        // Interior rearview mirror near top center of windscreen.
        const mirU = Math.min(u3 - 0.02, span[1] + (u3 - span[1]) * 0.18)
        const mirY = roofLine(mirU) - 0.09
        if (mirY > dashY + 0.15) m.rounded([0, mirY, zOf(mirU)], [0.18, 0.055, 0.04], DARK, 4, 10, 4)
      }
    }
  }

  const roofAt = (z: number) => {
    const u = uOf(z)
    if (!P.roof || !roofLine || u < P.roof[0][0] || u > P.roof[P.roof.length - 1][0]) return belt(u)
    return Math.max(belt(u), roofLine(u))
  }
  const end = (x: number, y: number, dir: 1 | -1) => {
    const endZ = (ax: number): number | null => {
      const target = Math.max(0, ax)
      let prevZ = dir * (L / 2)
      if (half(prevZ, y) >= target) return prevZ
      const steps = 40
      for (let k = 1; k <= steps; k++) {
        const z = dir * (L / 2 - (k / steps) * L * 0.4)
        if (half(z, y) >= target) {
          let lo = prevZ,
            hi = z
          for (let b = 0; b < 8; b++) {
            const mid = (lo + hi) / 2
            if (half(mid, y) >= target) hi = mid
            else lo = mid
          }
          return hi
        }
        prevZ = z
      }
      return null
    }
    const found = endZ(Math.abs(x))
    if (found === null) return null
    const d = 0.03
    const za = endZ(Math.abs(x) - d),
      zb = endZ(Math.abs(x) + d)
    const slope = za !== null && zb !== null ? (zb - za) / (2 * d) : 0
    // Outward normal in (x, z): front (−f′·sx, 1), rear (f′·sx, −1) with f′ the slope of z over |x|.
    const sx = Math.sign(x) || 1
    const yaw = dir > 0 ? Math.atan2(-slope * sx, 1) : Math.atan2(slope * sx, -1)
    return { z: found, yaw }
  }
  return { z: zOf, section, half, top: (z) => belt(uOf(z)), roof: roofAt, end }
}

/** Height at fraction `f` (0 bottom … 1 top) of the body's front (`dir` 1) or rear (−1) face, `depth` metres in from the end. */
export function faceY(b: Body, dir: 1 | -1, f: number, depth = 0.12): number {
  const s = b.section(dir * (b.z(1) - depth))
  const lo = Math.max(s.low, s.cut)
  return lo + (s.top - lo) * f
}

/**
 * A lamp, grille or badge-free panel on the body's front (`dir` 1) or rear (−1) at (x, y): a smooth
 * rounded box `size` (width, height, depth) facing out of the surface, sunk to `sink` of its depth.
 */
export function onEnd(
  m: MeshBuilder,
  b: Body,
  x: number,
  y: number,
  dir: 1 | -1,
  size: Vec3,
  s: Paint,
  sink = 0.55,
  e = 5
): boolean {
  // Above the nose or tail the search would land on the bonnet or boot lid: step down onto the end face.
  let at = b.end(x, y, dir)
  for (let k = 0; k < 20 && at && Math.abs(at.z - b.z(dir > 0 ? 1 : 0)) > 0.45; k++) at = b.end(x, (y -= 0.02), dir)
  if (!at) return false
  const nx = Math.sin(at.yaw),
    nz = Math.cos(at.yaw)
  const d = size[2] * (0.5 - sink)
  m.group([x + nx * d, y, at.z + nz * d], [0, at.yaw, 0], () => m.rounded([0, 0, 0], size, s, e, 14, 6))
  return true
}

/** A panel on the flank at (z, y) on side `side` (±1): door handles, side markers, trim strips. */
export function onSide(
  m: MeshBuilder,
  b: Body,
  z: number,
  y: number,
  side: number,
  size: Vec3,
  s: Paint,
  sink = 0.6,
  e = 5
): void {
  const x = b.half(z, y)
  if (x <= 0) return
  const d = 0.04
  const slope = (b.half(z + d, y) - b.half(z - d, y)) / (2 * d)
  // size = (depth out of the flank, height, length); turned to follow the flank's plan curve.
  m.group([side * (x + size[0] * (0.5 - sink)), y, z], [0, Math.atan2(slope * side, 1), 0], () =>
    m.rounded([0, 0, 0], size, s, e, 12, 6)
  )
}

/** Side mirrors anchored to the door shoulder / A-pillar corner with a sculpted stalk and sail plate. */
export function mirrors(m: MeshBuilder, b: Body, z: number, y: number, s: Paint, size: Vec3 = [0.2, 0.13, 0.1]): void {
  const topY = b.top(z)
  const anchorY = Math.min(y - 0.03, topY - 0.045)
  const headY = Math.min(y, topY + 0.15)
  for (const side of [-1, 1]) {
    const xDoor = Math.max(0.3, b.half(z, anchorY))
    const xHead = xDoor + size[0] * 0.44
    // Mounting sail rooted into the door shoulder so there is never a gap.
    m.rounded([side * (xDoor - 0.015), anchorY + 0.025, z + 0.02], [0.065, 0.075, 0.1], PLASTIC, 4, 10, 4)
    // Angled mirror stalk from inside the door shoulder directly into the mirror housing.
    m.beam(
      [side * (xDoor - 0.025), anchorY + 0.015, z + 0.015],
      [side * (xHead - size[0] * 0.18), headY - size[1] * 0.1, z],
      0.036,
      PLASTIC
    )
    // Sculpted mirror housing cap and rear reflective glass.
    m.rounded([side * xHead, headY, z], size, s, 3.2, 14, 6)
    m.box([side * xHead, headY, z - size[2] * 0.44], [size[0] * 0.8, size[1] * 0.72, 0.012], GLASS)
  }
}

/**
 * Recessed multi-part headlight pair on the front face: dark bezel housing, bright chrome reflector
 * dish, dark inner projector ring, and clear glass lens (`FINISH.glass`, non-glowing in daytime).
 */
export function headlampPair(m: MeshBuilder, b: Body, x: number, y: number, size: Vec3, sink = 0.68, e = 4.5): void {
  for (const side of [-1, 1]) {
    let yy = y
    let at = b.end(side * x, yy, 1)
    for (let k = 0; k < 20 && at && Math.abs(at.z - b.z(1)) > 0.45; k++) at = b.end(side * x, (yy -= 0.02), 1)
    if (!at) continue
    const nx = Math.sin(at.yaw),
      nz = Math.cos(at.yaw)
    const d = size[2] * (0.5 - sink)
    m.group([side * x + nx * d, yy, at.z + nz * d], [0, at.yaw, 0], () => {
      // Dark housing bezel
      m.rounded([0, 0, -size[2] * 0.12], [size[0] * 1.06, size[1] * 1.12, size[2] * 0.9], DARK, e, 14, 6)
      // Chrome reflector bowl recessed inside
      m.rounded([0, 0, -size[2] * 0.02], [size[0] * 0.9, size[1] * 0.82, size[2] * 0.62], CHROME, 3.5, 12, 5)
      // Outer clear glass lens flush with the body
      m.rounded([0, 0, size[2] * 0.16], [size[0] * 0.98, size[1] * 0.96, size[2] * 0.56], HEAD_LENS, e, 14, 6)
    })
  }
}

/**
 * Recessed multi-part taillight pair on the rear face: dark housing, ruby glass cover (`FINISH.glass`),
 * and optional amber indicator accent.
 */
export function taillampPair(
  m: MeshBuilder,
  b: Body,
  x: number,
  y: number,
  size: Vec3,
  sink = 0.68,
  e = 4.5,
  amber = true
): void {
  for (const side of [-1, 1]) {
    let yy = y
    let at = b.end(side * x, yy, -1)
    for (let k = 0; k < 20 && at && Math.abs(at.z - b.z(0)) > 0.45; k++) at = b.end(side * x, (yy -= 0.02), -1)
    if (!at) continue
    const nx = Math.sin(at.yaw),
      nz = Math.cos(at.yaw)
    const d = size[2] * (0.5 - sink)
    m.group([side * x + nx * d, yy, at.z + nz * d], [0, at.yaw, 0], () => {
      m.rounded([0, 0, -size[2] * 0.12], [size[0] * 1.06, size[1] * 1.1, size[2] * 0.9], DARK, e, 14, 6)
      m.rounded([0, 0, size[2] * 0.14], [size[0] * 0.98, size[1] * 0.96, size[2] * 0.56], TAIL_LENS, e, 14, 6)
      if (amber)
        m.rounded(
          [side * size[0] * 0.24, -size[1] * 0.22, size[2] * 0.22],
          [size[0] * 0.34, size[1] * 0.24, size[2] * 0.36],
          AMBER_LENS,
          4,
          10,
          4
        )
    })
  }
}

/** Recessed front grille with surround trim, dark mesh backing, and horizontal slats. */
export function grille(
  m: MeshBuilder,
  b: Body,
  y: number,
  width: number,
  height: number,
  bars = 3,
  surround: Paint = CHROME,
  barPaint: Paint = TRIM
): void {
  onEnd(m, b, 0, y, 1, [width + 0.05, height + 0.04, 0.07], surround, 0.66, 5)
  onEnd(m, b, 0, y, 1, [width, height, 0.08], DARK, 0.58, 5)
  for (let i = 0; i < bars; i++) {
    const t = bars === 1 ? 0 : (i / (bars - 1) - 0.5) * 0.68
    onEnd(m, b, 0, y + height * t, 1, [width * 0.94, Math.min(0.022, height * 0.12), 0.095], barPaint, 0.48, 6)
  }
}

/** License plate seated cleanly on the front (`dir` 1) or rear (−1) end. */
export function licensePlate(m: MeshBuilder, b: Body, y: number, dir: 1 | -1, width = 0.44, height = 0.11): void {
  onEnd(m, b, 0, y, dir, [width + 0.025, height + 0.02, 0.03], PLASTIC, 0.6, 8)
  onEnd(m, b, 0, y, dir, [width, height, 0.036], PLATE_WHITE, 0.45, 8)
}

/** Vertical door shut lines and lower sill crease hugging both flanks of `b`. */
export function doorSeams(m: MeshBuilder, b: Body, zs: number[], sillRatio = 0.16): void {
  const steps = 8
  for (const side of [-1, 1]) {
    for (const z of zs) {
      const s = b.section(z)
      const y0 = Math.max(s.low, s.cut) + (s.top - Math.max(s.low, s.cut)) * sillRatio
      const y1 = s.top - 0.035
      if (y1 - y0 < 0.15) continue
      let prev: Vec3 | null = null
      for (let i = 0; i <= steps; i++) {
        const y = y0 + ((y1 - y0) * i) / steps
        const x = b.half(z, y)
        if (x <= 0.1) continue
        const cur: Vec3 = [side * (x + 0.002), y, z]
        if (prev) m.beam(prev, cur, 0.009, DARK)
        prev = cur
      }
    }
    // Lower door shut line connecting the bottom of the first and last vertical seam.
    if (zs.length >= 2) {
      const zMin = Math.min(...zs),
        zMax = Math.max(...zs)
      const n = 10
      let prev: Vec3 | null = null
      for (let i = 0; i <= n; i++) {
        const z = zMin + ((zMax - zMin) * i) / n
        const s = b.section(z)
        const y = Math.max(s.low, s.cut) + (s.top - Math.max(s.low, s.cut)) * sillRatio
        const x = b.half(z, y)
        if (x <= 0.1) continue
        const cur: Vec3 = [side * (x + 0.002), y, z]
        if (prev) m.beam(prev, cur, 0.009, DARK)
        prev = cur
      }
    }
  }
}

/** Pair of dark windscreen wipers resting at the base of the windscreen. */
export function wipers(m: MeshBuilder, b: Body, u: number, width: number): void {
  const z = b.z(u)
  const y = b.top(z) + 0.015
  for (const ox of [-width * 0.28, width * 0.08]) {
    m.beam([ox, y, z + 0.02], [ox + width * 0.34, y + 0.04, z - 0.04], 0.014, DARK)
  }
}

/** Smooth chrome exhaust tailpipe tips at the rear valence. */
export function exhaustTips(m: MeshBuilder, xs: number[], y: number, z: number, radius = 0.038): void {
  for (const x of xs) {
    m.lathe(
      'z',
      [x, y, z],
      [
        [radius, -0.06],
        [radius, 0.06],
        [radius * 0.82, 0.06],
        [radius * 0.82, -0.02]
      ],
      CHROME,
      14
    )
    m.lathe(
      'z',
      [x, y, z - 0.01],
      [
        [0.001, -0.01],
        [radius * 0.78, -0.01],
        [radius * 0.78, 0.02]
      ],
      DARK,
      12
    )
  }
}

/** Smooth protective fender-flare cladding hugging each wheel arch (SUVs and off-road trims). */
export function archFlares(
  m: MeshBuilder,
  b: Body,
  axles: number[],
  r: number,
  arch = 1.16,
  thickness = 0.058,
  out = 0.026,
  s: Paint = PLASTIC
): void {
  const R = r * arch + 0.02
  const segs = 16
  const cross = 8
  for (const side of [-1, 1]) {
    for (const zc of axles) {
      const sillY = Math.max(b.section(zc - R - 0.04).low, b.section(zc + R + 0.04).low)
      const sinMin = Math.max(-0.45, Math.min(0.4, (sillY + 0.02 - r) / R))
      const a0 = Math.asin(sinMin)
      const a1 = Math.PI - a0
      const rows: Vec3[][] = []
      for (let i = 0; i <= segs; i++) {
        const a = a0 + ((a1 - a0) * i) / segs
        const ca = Math.cos(a),
          sa = Math.sin(a)
        const rMid = R + thickness * 0.45
        const z = zc + rMid * ca
        const y = r + rMid * sa
        const hx = b.half(z, Math.min(b.top(z) - 0.03, y + thickness * 0.35))
        const xBase = hx > 0.2 ? hx : b.section(z).w * 0.95
        const ringPts: Vec3[] = []
        for (let j = 0; j < cross; j++) {
          const ph = (j / cross) * Math.PI * 2
          const dr = Math.cos(ph) * (thickness * 0.55)
          const dx = Math.sin(ph) * out
          ringPts.push([side * (xBase + out * 0.25 + dx), y + dr * sa, z + dr * ca])
        }
        rows.push(ringPts)
      }
      m.surface(rows, () => s, true, [s, s])
    }
  }
}

/** Horizontal panel shut lines on the bonnet or trunk deck (`u0..u1` along the vehicle). */
export function deckSeams(m: MeshBuilder, b: Body, u0: number, u1: number, widthFrac = 0.78): void {
  const steps = 8
  for (const side of [-1, 1]) {
    let prev: Vec3 | null = null
    for (let i = 0; i <= steps; i++) {
      const u = u0 + ((u1 - u0) * i) / steps
      const z = b.z(u)
      const s = b.section(z)
      const y = s.top + 0.001
      const x = side * s.w * widthFrac
      const cur: Vec3 = [x, y, z]
      if (prev) m.beam(prev, cur, 0.0045, DARK)
      prev = cur
    }
  }
  // Transverse shut line at u0 and u1.
  for (const u of [u0, u1]) {
    const z = b.z(u)
    const s = b.section(z)
    const hw = s.w * widthFrac
    m.beam([-hw, s.top + 0.001, z], [hw, s.top + 0.001, z], 0.0045, DARK)
  }
}
