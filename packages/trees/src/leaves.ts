import { crownExtent, crownProfile, type TreeSkeleton } from './space-colonization.ts'
import type { LeafShape, TreeParams } from './species.ts'
import { addFruit } from './special.ts'
import { cross, dot, linearColor, normalize, pushVertex, type MeshArrays, type Vec3 } from './tube-mesh.ts'

/** Card width / height per leaf shape (cards are taller than wide for needle and cypress sprays). */
const ASPECT: Record<LeafShape, number> = {
  broad: 1,
  oak: 0.96,
  maple: 1.05,
  beech: 0.96,
  birch: 0.92,
  apple: 0.96,
  cypress: 0.92,
  needle: 0.62,
  palm: 1,
  fern: 1,
  blade: 0.12,
  none: 1
}

/**
 * Appends leaf cards clumped on the outer twigs of a skeleton: dense bouquets around twig tips (`tipDistance === 0..1`)
 * while leaving thick structural scaffold limbs bare and clear trunks lifted. Broadleaf cards clump outward around
 * twigs (or drape along pendulous tips); cypress sprays sweep steeply upward in soft overlapping plumes; needle
 * sprays lie along horizontal boughs. Normals blend local twig-clump shading with macro crown lighting so foliage
 * reads as articulated 3D clusters rather than one uniform sphere.
 *
 * @param detail 1 = full; lower values place fewer, larger cards (for simplified levels of detail).
 */
export function addLeafCards(
  out: MeshArrays,
  sk: TreeSkeleton,
  params: TreeParams,
  rand: () => number,
  detail = 1
): void {
  if (params.leafShape === 'none' || params.leafDensity <= 0) return
  const keep = Math.min(1, Math.max(0.2, detail))
  const size = params.leafSize / Math.min(1.8, Math.sqrt(keep))
  const aspect = ASPECT[params.leafShape]
  const needle = params.leafShape === 'needle'
  const cypress = params.leafShape === 'cypress'
  const conifer = needle || cypress
  if (cypress) {
    addCypressFoliage(out, sk, params, rand, detail)
    return
  }
  const clump = Math.max(0, Math.min(1, params.leafClump ?? 0.45))
  const pendulous = Math.max(0, Math.min(1, params.pendulous ?? 0))
  const base = linearColor(params.leafColor)
  const [cx, cy, cz] = sk.crownCenter
  const R = Math.max(params.crownRadius, 0.1)
  const H = Math.max(params.crownShape === 'sphere' ? R : params.crownHeight / 2, 0.1)
  const extent = crownExtent(params)
  const P = sk.positions

  // Enforce lifted clear trunk on mature trees and cypress; keep small shrubs/orchards proportional.
  const liftedTrunk = (!needle && params.trunkHeight >= 2.0) || cypress
  const minNodeY = needle
    ? extent.bottom - params.segmentLength
    : liftedTrunk
      ? params.trunkHeight * 0.98
      : params.trunkHeight * 0.78
  const minCardY = liftedTrunk ? params.trunkHeight * 0.95 : params.trunkHeight * 0.62

  // Skip thick structural scaffold limbs on broadleaf trees so bark limbs stay visible through crown gaps.
  const maxLeafBranchRadius = !conifer
    ? Math.max(params.tipRadius * 3.5, params.baseRadius * (0.17 - 0.065 * clump))
    : Infinity

  for (let i = 1; i < sk.count; i++) {
    const td = sk.tipDistance[i]
    const p: Vec3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
    if (p[1] < minNodeY) continue
    if (sk.radius[i] > maxLeafBranchRadius) continue
    const rel: Vec3 = [(p[0] - cx) / R, (p[1] - cy) / H, (p[2] - cz) / R]
    const depth = Math.min(1, Math.hypot(...rel))
    // Keep thin outer perimeter twigs clothed two steps further back so no bare stick pokes out of the crown edge.
    const isOuterTwig = !conifer && depth > 0.72 && sk.radius[i] < maxLeafBranchRadius * 0.55
    const effectiveDepth = isOuterTwig ? params.leafDepth + 2 : params.leafDepth
    if (td > effectiveDepth) continue

    // Clump foliage onto outer twigs with smooth continuity across td = 0..2 so outer sprays tie into visible twigs.
    let densityMul = 1
    if (!conifer && clump > 0) {
      if (td === 0) densityMul = 1 + 0.55 * clump
      else if (td === 1) densityMul = 1 + 0.36 * clump
      else if (td === 2) densityMul = Math.max(0.5, 0.94 - 0.28 * clump)
      else densityMul = Math.max(isOuterTwig ? 0.38 : 0.14, (0.76 - 0.52 * clump) / (1 + (td - 2) * 0.72))
    }
    let cards = params.leafDensity * keep * densityMul
    if (isOuterTwig && cards < 1.1) cards = 1.1

    const q = sk.parent[i]
    const along = normalize([p[0] - P[q * 3], p[1] - P[q * 3 + 1], p[2] - P[q * 3 + 2]])
    const outward = normalize(rel)
    const vertGrad = Math.max(0, Math.min(1, (p[1] - extent.bottom) / Math.max(extent.height, 0.1)))
    const horizDist = Math.hypot(p[0] - cx, p[2] - cz)

    // Per-twig bouquet phase so fanned cards form coherent 3D foliage tufts around each twig tip.
    const tuftPhase = rand() * Math.PI * 2
    const weepingTwig = !conifer && pendulous > 0.1 && along[1] < -0.2
    const lowEdge = liftedTrunk && p[1] < params.trunkHeight + size * 1.15
    let kCard = 0

    while (cards > 0) {
      if (cards < 1 && rand() > cards) break
      cards--
      const r3: Vec3 = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1]
      const fanAngle = tuftPhase + kCard * 2.39996 + (rand() - 0.5) * 0.5
      kCard++

      let axis: Vec3
      let normal: Vec3
      if (needle) {
        // Needle sprays follow horizontal boughs and face mostly up.
        axis = normalize([along[0] + r3[0] * 0.3, along[1] * 0.6 + r3[1] * 0.2, along[2] + r3[2] * 0.3])
        const up: Vec3 = [r3[0] * 0.5, 1, r3[2] * 0.5]
        normal = normalize(sub(up, scale(axis, dot(up, axis))))
      } else if (cypress) {
        // Fastigiate cypress: fine scale-leaf tufts hug the tapering flame column continuously with no splayed spikes.
        const radX = horizDist > 0.08 ? (p[0] - cx) / horizDist : Math.cos(fanAngle)
        const radZ = horizDist > 0.08 ? (p[2] - cz) / horizDist : Math.sin(fanAngle)
        const tangX = -radZ
        const tangZ = radX
        const slopeTilt = vertGrad > 0.14 ? -0.15 * vertGrad : 0.07 * (1 - vertGrad / 0.14)
        const tangSway = Math.cos(fanAngle) * 0.15
        axis = normalize([
          radX * slopeTilt + tangX * tangSway + r3[0] * 0.07,
          0.96 + r3[1] * 0.06,
          radZ * slopeTilt + tangZ * tangSway + r3[2] * 0.07
        ])
        // Wrap cupped tufts tangentially/obliquely around the column (±35°), never sticking out 90° like radial fins.
        const wrap = (kCard % 2 === 0 ? 1 : -1) * (0.24 + 0.38 * rand())
        const cw = Math.cos(wrap)
        const sw = Math.sin(wrap)
        const rad: Vec3 = [
          radX * cw + tangX * sw + r3[0] * 0.12,
          0.18 + r3[1] * 0.12,
          radZ * cw + tangZ * sw + r3[2] * 0.12
        ]
        normal = normalize(sub(rad, scale(axis, dot(rad, axis))))
      } else if (weepingTwig) {
        // Weeping birch tips drape downward along their pendulous shoot while facing outward toward sky/viewer.
        axis = normalize([
          along[0] * 0.72 + Math.cos(fanAngle) * 0.3 + r3[0] * 0.18,
          Math.min(-0.22, along[1] * 0.78 - 0.22) + r3[1] * 0.16,
          along[2] * 0.72 + Math.sin(fanAngle) * 0.3 + r3[2] * 0.18
        ])
        const r = normalize([
          outward[0] * 0.78 + Math.cos(fanAngle + 1.1) * 0.28 + r3[0] * 0.22,
          0.42 + outward[1] * 0.25 + r3[1] * 0.2,
          outward[2] * 0.78 + Math.sin(fanAngle + 1.1) * 0.28 + r3[2] * 0.22
        ])
        normal = normalize(sub(r, scale(axis, dot(r, axis))))
      } else {
        // Broadleaf twig bouquet: orient the card's broad face (`normal`) FIRST toward the phototropic outward crown
        // dome (skyward + outward + soft bouquet variation), then orthogonalize the shoot `axis` into the dome tangent.
        // Putting `normal` outward+upward (instead of forcing `axis` outward) guarantees cards present full faces to
        // BOTH exterior eye-level views and interior upward close-ups with zero radial edge-on slivers.
        const fanX = Math.cos(fanAngle)
        const fanZ = Math.sin(fanAngle)
        const fanPerpX = Math.cos(fanAngle + 1.15)
        const fanPerpZ = Math.sin(fanAngle + 1.15)
        const domeOut = 0.58 + 0.34 * depth
        const domeUp = 0.64 + Math.max(0, outward[1]) * 0.25
        let n = normalize([
          outward[0] * domeOut + fanPerpX * 0.3 + r3[0] * 0.16,
          domeUp + r3[1] * 0.14,
          outward[2] * domeOut + fanPerpZ * 0.3 + r3[2] * 0.16
        ])
        // Enforce oblique dome band: never vertical knife-blade (n.y < 0.46) and never flat horizontal pancake at outer edge.
        if (n[1] < 0.46) {
          n = normalize([n[0] * 0.72, 0.54, n[2] * 0.72])
        } else if (depth > 0.55 && n[1] > 0.8) {
          n = normalize([outward[0] * 0.74 + fanPerpX * 0.22, 0.62, outward[2] * 0.74 + fanPerpZ * 0.22])
        }
        normal = n

        const spread = 0.65 - 0.16 * clump
        const yBias = lowEdge ? 0.2 : -0.04
        const rawAxis: Vec3 = [
          along[0] * 0.55 + fanX * spread + r3[0] * 0.26,
          along[1] * 0.45 + r3[1] * 0.32 + yBias,
          along[2] * 0.55 + fanZ * spread + r3[2] * 0.26
        ]
        const proj = sub(rawAxis, scale(normal, dot(rawAxis, normal)))
        axis = Math.hypot(proj[0], proj[1], proj[2]) > 1e-4 ? normalize(proj) : normalize(cross(normal, [0, 1, 0]))
      }

      const side = normalize(cross(axis, normal))
      const h = size * (0.78 + 0.42 * rand())
      const w = h * aspect
      // Anchor broadleaf cards tightly onto the twig so outer sprays never read as detached floating clumps.
      const startAlong = needle ? -0.15 * h : (-0.32 + 0.1 * rand()) * h
      const jitterRad = !conifer ? h * 0.028 : h * 0.06
      const origin: Vec3 = [
        p[0] + axis[0] * startAlong + Math.cos(fanAngle) * jitterRad,
        p[1] + axis[1] * startAlong + (lowEdge ? Math.abs(r3[1]) * jitterRad : r3[1] * jitterRad * 0.45),
        p[2] + axis[2] * startAlong + Math.sin(fanAngle) * jitterRad
      ]

      // 3D double-curved (cupped across width + arched/drooped along shoot) vertex offsets so no viewing angle
      // collapses a leaf card into a razor-thin edge-on needle sliver while avoiding sharp fold creases.
      const cupScale = (needle ? 0.14 : 0.19) * (0.85 + 0.3 * rand())
      const archScale = (needle ? 0.12 : 0.16) * (0.85 + 0.3 * rand())
      const droopScale = (needle ? 0.1 : 0.18) * (0.85 + 0.3 * rand())
      const twist = (rand() * 2 - 1) * 0.055 * w
      const cup = cupScale * w
      const arch = archScale * h
      const droop = droopScale * h

      // 7-vertex cupped+arched dome covering [0,1]x[0,1]: base (0,0),(1,0); mid (0,.5),(0.5,.5),(1,.5); tip (0,1),(1,1).
      // Base corners sit at z=0 so the woody stem (u=0.5, v=0) stays anchored directly on the twig.
      const cardVerts: readonly [number, number, number, number, number][] = [
        // [u, v, zOff, tiltSide, tiltAxis]
        [0, 0, 0, -0.32, -0.24],
        [1, 0, 0, 0.32, -0.24],
        [0, 0.5, arch * 0.62 - twist * 0.4, -0.44, 0.05],
        [0.5, 0.5, arch + cup, 0, 0.08],
        [1, 0.5, arch * 0.62 + twist * 0.4, 0.44, 0.05],
        [0, 1, -droop + twist, -0.34, 0.38],
        [1, 1, -droop - twist, 0.34, 0.38]
      ]

      // Lift any low-crown card cleanly above the pedestrian clear-trunk line.
      let liftY = 0
      if (liftedTrunk) {
        let lowestCorner = Infinity
        for (let k = 0; k < cardVerts.length; k++) {
          const [u, v, zOff] = cardVerts[k]
          const x = (u - 0.5) * w
          const y = v * h
          const py = origin[1] + side[1] * x + axis[1] * y + normal[1] * zOff
          if (py < lowestCorner) lowestCorner = py
        }
        if (lowestCorner < minCardY) liftY = minCardY - lowestCorner
      }

      const vary = 1 + (rand() * 2 - 1) * params.leafColorVariation
      const warm = (rand() * 2 - 1) * params.leafColorVariation * 0.6
      // Richer canopy AO: deep shaded interior (especially cypress core) with sunlit outer tufts.
      const ao = cypress
        ? Math.min(1.04, 0.44 + 0.42 * depth ** 1.15 + 0.16 * vertGrad)
        : Math.min(1.06, 0.52 + 0.34 * depth ** 1.25 + 0.16 * vertGrad)
      const card = rand()
      const color: Vec3 = [base[0] * vary * ao * (1 + warm), base[1] * vary * ao, base[2] * vary * ao * (1 - warm)]

      // Needles keep a crossed pair for spruce/pine boughs; broadleaf and cypress use 3D cupped+arched domes
      // (no flat 90° crossed planes that create razor edges in close-ups or radial shark-fins on cypress).
      const planes: readonly [Vec3, Vec3][] = needle
        ? [
            [side, normal],
            [normal, side]
          ]
        : [[side, normal]]

      for (const [cardSide, cardNormal] of planes) {
        const v0 = out.positions.length / 3
        for (let k = 0; k < cardVerts.length; k++) {
          const [u, v, zOff, tiltS, tiltA] = cardVerts[k]
          const x = (u - 0.5) * w
          const y = v * h
          const px = origin[0] + cardSide[0] * x + axis[0] * y + cardNormal[0] * zOff
          const py = origin[1] + liftY + cardSide[1] * x + axis[1] * y + cardNormal[1] * zOff
          const pz = origin[2] + cardSide[2] * x + axis[2] * y + cardNormal[2] * zOff

          // Local cupped-surface normal follows the 3D dome curvature smoothly across the spray.
          const cnx = cardNormal[0] + cardSide[0] * tiltS + axis[0] * tiltA
          const cny = cardNormal[1] + cardSide[1] * tiltS + axis[1] * tiltA
          const cnz = cardNormal[2] + cardSide[2] * tiltS + axis[2] * tiltA
          const cnl = Math.hypot(cnx, cny, cnz) || 1

          // Blend local cupped normal + twig-clump normal + macro crown normal so lobes & tufts shade as 3D masses.
          let lx = px - p[0]
          let ly = py - p[1] + h * 0.25
          let lz = pz - p[2]
          const ll = Math.hypot(lx, ly, lz) || 1
          lx /= ll
          ly /= ll
          lz /= ll

          let sx = (px - cx) / R
          let sy = (py - cy) / H
          let sz = (pz - cz) / R
          const sl = Math.hypot(sx, sy, sz) || 1
          sx /= sl
          sy /= sl
          sz /= sl

          const wCard = cypress ? 0.26 : 0.28
          const wLocal = needle ? 0.28 : cypress ? 0.26 : 0.38
          const wMacro = 1 - wCard - wLocal
          const nx = (cnx / cnl) * wCard + lx * wLocal + sx * wMacro
          const ny = (cny / cnl) * wCard + ly * wLocal + sy * wMacro + (cypress ? 0.08 : 0.14)
          const nz = (cnz / cnl) * wCard + lz * wLocal + sz * wMacro
          const nl = Math.hypot(nx, ny, nz) || 1
          pushVertex(out, px, py, pz, nx / nl, ny / nl, nz / nl, u, v, color[0], color[1], color[2], card)
        }
        // 6 triangles around the central dome vertex v0 + 3.
        out.indices.push3(v0, v0 + 1, v0 + 3)
        out.indices.push3(v0, v0 + 3, v0 + 2)
        out.indices.push3(v0 + 1, v0 + 4, v0 + 3)
        out.indices.push3(v0 + 2, v0 + 3, v0 + 5)
        out.indices.push3(v0 + 3, v0 + 4, v0 + 6)
        out.indices.push3(v0 + 3, v0 + 6, v0 + 5)
      }
    }
  }
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]

/**
 * Generates a soft, continuous, velvety columnar Italian-cypress foliage mass with fine feathery frond edge breakup:
 * a shaded inner core shell cloaks the central leader completely (zero bare trunk or sky holes), surrounded by a
 * dense golden-angle phyllotactic mantle of gently cupped, upward-sweeping scale-leaf plumes hugging the smooth
 * flame silhouette with subtle tall vertical fluting.
 */
function addCypressFoliage(
  out: MeshArrays,
  sk: TreeSkeleton,
  params: TreeParams,
  rand: () => number,
  detail: number
): void {
  const keep = Math.min(1, Math.max(0.2, detail))
  const base = linearColor(params.leafColor)
  const extent = crownExtent(params)
  const yBot = Math.max(params.trunkHeight * 0.99, extent.bottom)
  const yTop = extent.bottom + extent.height
  const H = Math.max(yTop - yBot, 0.5)
  const R = Math.max(params.crownRadius, 0.2)
  const [cx, cy, cz] = sk.crownCenter
  const aspect = ASPECT.cypress
  const baseSize = params.leafSize / Math.min(1.6, Math.sqrt(keep))
  const minCardY = params.trunkHeight * 0.96

  // Tall, low-frequency vertical fluting phases (characteristic of real mature Cupressus sempervirens).
  const ph1 = rand() * Math.PI * 2
  const ph2 = rand() * Math.PI * 2
  const ph3 = rand() * Math.PI * 2
  const irreg = Math.max(0, Math.min(0.35, params.crownIrregularity ?? 0.12))

  // Sample the smooth flame radius + organic tall vertical billowing/fluting (breaks up regular shingle grids
  // while keeping the silhouette continuous and soft, with zero horizontal steps or stacked blobs).
  const flameR = (t: number, theta: number) => {
    const prof = crownProfile(params.crownShape, Math.max(0, Math.min(1, t)))
    const flute =
      0.48 * Math.sin(3 * theta + ph1 + 0.5 * t) +
      0.32 * Math.sin(5 * theta + ph2 - 0.8 * t) +
      0.2 * Math.cos(2 * theta + ph3 + 1.4 * t)
    const billow = 0.5 * Math.sin(4 * theta + ph2 + 2.4 * t) * Math.sin(Math.PI * t)
    const groove = 1 + (0.11 + irreg * 0.32) * (flute * 0.72 + billow * 0.28) * Math.sin(Math.PI * Math.min(1, Math.max(0, t)))
    return { r: R * prof * groove, flute: flute * 0.72 + billow * 0.28 }
  }

  // Gentle linear interpolation from trunk base toward crownCenter so foliage stays centered on the trunk.
  const axisAt = (y: number): [number, number] => {
    const frac = Math.max(0, Math.min(1, (y - yBot) / H))
    return [cx * (0.4 + 0.6 * frac), cz * (0.4 + 0.6 * frac)]
  }

  // Helper emitting one gently cupped+arched 7-vertex feathery cypress foliage plume.
  const emitPlume = (
    px: number,
    py: number,
    pz: number,
    radX: number,
    radZ: number,
    slopeRad: number,
    wrapAngle: number,
    w: number,
    h: number,
    ao: number,
    cupMul: number,
    edgeTilt: number
  ) => {
    const tangX = -radZ
    const tangZ = radX
    const r3: Vec3 = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1]
    const axis = normalize([
      radX * (slopeRad + edgeTilt) + tangX * (r3[0] * 0.22),
      0.95 + r3[1] * 0.06,
      radZ * (slopeRad + edgeTilt) + tangZ * (r3[2] * 0.22)
    ])
    const cw = Math.cos(wrapAngle)
    const sw = Math.sin(wrapAngle)
    const rad: Vec3 = [
      radX * cw + tangX * sw + r3[0] * 0.1,
      0.16 + r3[1] * 0.1,
      radZ * cw + tangZ * sw + r3[2] * 0.1
    ]
    const normal = normalize(sub(rad, scale(axis, dot(rad, axis))))
    const side = normalize(cross(axis, normal))

    // Center the card gently around (px, py, pz) so overlapping plumes shingle continuously up the column.
    const startAlong = -0.36 * h
    const ox = px + axis[0] * startAlong
    const oy = py + axis[1] * startAlong
    const oz = pz + axis[2] * startAlong

    const cup = (0.16 * cupMul) * w * (0.85 + 0.3 * rand())
    const arch = 0.1 * h * (0.85 + 0.3 * rand())
    const droop = 0.06 * h * (0.85 + 0.3 * rand())
    const twist = (rand() * 2 - 1) * 0.03 * w

    const cardVerts: readonly [number, number, number, number, number][] = [
      [0, 0, -cup * 0.3, -0.28, -0.18],
      [1, 0, -cup * 0.3, 0.28, -0.18],
      [0, 0.5, arch * 0.35 - cup * 0.25 - twist * 0.4, -0.36, 0.04],
      [0.5, 0.5, arch + cup * 0.65, 0, 0.08],
      [1, 0.5, arch * 0.35 - cup * 0.25 + twist * 0.4, 0.36, 0.04],
      [0, 1, -droop - cup * 0.2 + twist, -0.26, 0.28],
      [1, 1, -droop - cup * 0.2 - twist, 0.26, 0.28]
    ]

    let liftY = 0
    let lowest = Infinity
    for (let k = 0; k < cardVerts.length; k++) {
      const [u, v, zOff] = cardVerts[k]
      const vy = oy + side[1] * ((u - 0.5) * w) + axis[1] * (v * h) + normal[1] * zOff
      if (vy < lowest) lowest = vy
    }
    if (lowest < minCardY) liftY = minCardY - lowest

    const vary = 1 + (rand() * 2 - 1) * params.leafColorVariation
    const warm = (rand() * 2 - 1) * params.leafColorVariation * 0.5
    const color: Vec3 = [base[0] * vary * ao * (1 + warm), base[1] * vary * ao, base[2] * vary * ao * (1 - warm)]
    const card = rand()

    const v0 = out.positions.length / 3
    for (let k = 0; k < cardVerts.length; k++) {
      const [u, v, zOff, tiltS, tiltA] = cardVerts[k]
      const x = (u - 0.5) * w
      const y = v * h
      const vx = ox + side[0] * x + axis[0] * y + normal[0] * zOff
      const vy = oy + liftY + side[1] * x + axis[1] * y + normal[1] * zOff
      const vz = oz + side[2] * x + axis[2] * y + normal[2] * zOff

      // Blend gentle local plume curvature with smooth macro columnar normal so the mass shades like velvet foliage.
      const cnx = normal[0] + side[0] * tiltS + axis[0] * tiltA
      const cny = normal[1] + side[1] * tiltS + axis[1] * tiltA
      const cnz = normal[2] + side[2] * tiltS + axis[2] * tiltA
      const cnl = Math.hypot(cnx, cny, cnz) || 1

      let sx = (vx - cx) / R
      let sy = ((vy - cy) / (H * 0.5)) * 0.35
      let sz = (vz - cz) / R
      const sl = Math.hypot(sx, sy, sz) || 1
      sx /= sl
      sy /= sl
      sz /= sl

      const wCard = 0.34
      const wMacro = 1 - wCard
      const nx = (cnx / cnl) * wCard + sx * wMacro
      const ny = (cny / cnl) * wCard + sy * wMacro + 0.14
      const nz = (cnz / cnl) * wCard + sz * wMacro
      const nl = Math.hypot(nx, ny, nz) || 1
      pushVertex(out, vx, vy, vz, nx / nl, ny / nl, nz / nl, u, v, color[0], color[1], color[2], card)
    }
    out.indices.push3(v0, v0 + 1, v0 + 3)
    out.indices.push3(v0, v0 + 3, v0 + 2)
    out.indices.push3(v0 + 1, v0 + 4, v0 + 3)
    out.indices.push3(v0 + 2, v0 + 3, v0 + 5)
    out.indices.push3(v0 + 3, v0 + 4, v0 + 6)
    out.indices.push3(v0 + 3, v0 + 6, v0 + 5)
  }

  // Scale total plume count smoothly by crown surface area, leafDensity and detail level.
  const densityScale = (params.leafDensity / 4.2) * keep
  const totalOuter = Math.round(1750 * densityScale)
  const totalCore = Math.round(700 * densityScale)
  const golden = 2.399963229728653

  // Build cumulative surface-area CDF along t in [0, 1] so outer plumes pack with uniform continuous density everywhere.
  const steps = 128
  const cdf = new Float64Array(steps + 1)
  for (let i = 1; i <= steps; i++) {
    const tMid = (i - 0.5) / steps
    const rFactor = Math.max(0.14, crownProfile(params.crownShape, tMid))
    cdf[i] = cdf[i - 1] + rFactor
  }
  const totalArea = cdf[steps] || 1
  const sampleT = (u: number) => {
    const target = u * totalArea
    let lo = 0
    let hi = steps
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (cdf[mid] <= target) lo = mid
      else hi = mid
    }
    const span = cdf[hi] - cdf[lo] || 1
    return (lo + (target - cdf[lo]) / span) / steps
  }

  // 1) Dense shadowed inner core shell cloaking the central trunk completely (zero sky holes or exposed bare pole).
  const coreBaseAz = rand() * Math.PI * 2
  for (let i = 0; i < totalCore; i++) {
    const t = Math.min(0.95, Math.max(0.02, sampleT((i + 0.5) / totalCore) + (rand() - 0.5) * 0.012))
    const theta = coreBaseAz + i * golden + (rand() - 0.5) * 0.3
    const y = yBot + t * H
    const [ax, az] = axisAt(y)
    const { r: outerR } = flameR(t, theta)
    const rad = outerR * (0.28 + 0.42 * rand())
    const radX = Math.cos(theta)
    const radZ = Math.sin(theta)
    const sizeTap = 0.62 + 0.46 * (1 - 0.52 * t)
    const h = baseSize * sizeTap * (1.05 + 0.35 * rand())
    const w = h * aspect * 1.08
    const ao = 0.36 + 0.16 * t + 0.08 * rand()
    emitPlume(ax + radX * rad, y, az + radZ * rad, radX, radZ, -0.05, (rand() - 0.5) * 0.65, w, h, ao, 0.85, 0)
  }

  // 2) Continuous outer columnar mantle + fine feathery edge plumes following the smooth flame slope.
  const outerBaseAz = rand() * Math.PI * 2
  for (let i = 0; i < totalOuter; i++) {
    const t = Math.min(0.985, Math.max(0.008, sampleT((i + 0.5) / totalOuter) + (rand() - 0.5) * 0.022))
    const theta = outerBaseAz + i * golden + (rand() - 0.5) * 0.55
    const y = yBot + t * H
    const [ax, az] = axisAt(y)
    const { r: outerR, flute } = flameR(t, theta)
    const rPrev = crownProfile(params.crownShape, Math.max(0, t - 0.025))
    const rNext = crownProfile(params.crownShape, Math.min(1, t + 0.025))
    const slopeRad = Math.max(-0.34, Math.min(0.32, ((rNext - rPrev) / 0.05) * (R / H)))

    // Mix tightly shingled inner-surface plumes (70%) with organic feathery edge tufts (30%) to break up any grid.
    const isEdgeTip = i % 3 === 0
    const radFrac = isEdgeTip ? 0.9 + 0.16 * rand() : 0.72 + 0.24 * rand()
    const rad = outerR * radFrac
    const radX = Math.cos(theta)
    const radZ = Math.sin(theta)
    const sizeTap = 0.54 + 0.48 * (1 - 0.52 * t)
    const h = baseSize * sizeTap * (isEdgeTip ? 0.68 + 0.44 * rand() : 0.76 + 0.5 * rand())
    const w = h * aspect
    // Subtle natural tonal depth between vertical cypress ridges/grooves and inner/outer tufts.
    const fluteShade = 0.9 + 0.12 * flute
    const ao = Math.min(1.08, (0.54 + 0.34 * radFrac + 0.14 * t) * fluteShade)
    const wrap = (i % 2 === 0 ? 1 : -1) * (isEdgeTip ? 0.14 + 0.42 * rand() : 0.22 + 0.52 * rand())
    const edgeTilt = isEdgeTip ? 0.1 + 0.09 * rand() : 0.02 + 0.04 * rand()
    emitPlume(ax + radX * rad, y, az + radZ * rad, radX, radZ, slopeRad, wrap, w, h, ao, isEdgeTip ? 1.05 : 0.8, edgeTilt)
  }

  // 3) Soft delicate spire apex cluster capping the very top smoothly without a blunt stub.
  const apexCount = Math.max(8, Math.round(14 * keep))
  const [topX, topZ] = axisAt(yTop)
  for (let i = 0; i < apexCount; i++) {
    const theta = (i / apexCount) * Math.PI * 2 + rand() * 0.4
    const t = 0.93 + 0.062 * (i / apexCount)
    const y = yBot + t * H
    const rad = R * Math.max(0.03, crownProfile(params.crownShape, t)) * (0.4 + 0.5 * rand())
    const radX = Math.cos(theta)
    const radZ = Math.sin(theta)
    const h = baseSize * (0.52 - 0.14 * ((t - 0.93) / 0.07)) * (0.85 + 0.3 * rand())
    const w = h * aspect * 0.85
    const ao = Math.min(1.06, 0.88 + 0.14 * rand())
    emitPlume(topX + radX * rad, y, topZ + radZ * rad, radX, radZ, -0.12, (rand() - 0.5) * 0.5, w, h, ao, 0.8, 0.02)
  }
}

/** Hangs fruit (apples, berries) under the outer twigs: `fruit` per node within two steps of a tip. */
export function addTreeFruit(
  out: MeshArrays,
  sk: TreeSkeleton,
  params: TreeParams,
  rand: () => number,
  detail = 1
): void {
  if (params.fruit <= 0) return
  const P = sk.positions
  const keep = Math.min(1, Math.max(0.3, detail))
  const minFruitY = params.trunkHeight >= 2.0 ? params.trunkHeight * 0.96 : params.trunkHeight * 0.72
  for (let i = 1; i < sk.count; i++) {
    if (sk.tipDistance[i] > Math.min(2, params.leafDepth)) continue
    if (P[i * 3 + 1] < minFruitY) continue
    if (rand() > params.fruit * keep) continue
    const r = (params.fruitSize / 2) * (0.8 + 0.4 * rand())
    const center: Vec3 = [
      P[i * 3] + (rand() - 0.5) * params.leafSize * 0.4,
      P[i * 3 + 1] - r * 1.6,
      P[i * 3 + 2] + (rand() - 0.5) * params.leafSize * 0.4
    ]
    const palette = params.fruitColors.length ? params.fruitColors : ['#b3261e']
    const c = linearColor(palette[Math.floor(rand() * palette.length) % palette.length])
    const v = 0.85 + 0.3 * rand()
    addFruit(out, center, r, [c[0] * v, c[1] * v, c[2] * v], rand())
  }
}
