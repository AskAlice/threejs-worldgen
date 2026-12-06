import { crownExtent, type TreeSkeleton } from './space-colonization.ts'
import type { LeafShape, TreeParams } from './species.ts'
import { addFruit } from './special.ts'
import { cross, dot, linearColor, normalize, pushVertex, type MeshArrays, type Vec3 } from './tube-mesh.ts'

/** Card width / height per leaf shape (cards are taller than wide for needle and cypress sprays). */
const ASPECT: Record<LeafShape, number> = {
  broad: 1,
  oak: 0.95,
  maple: 1.05,
  beech: 0.95,
  birch: 0.92,
  apple: 0.95,
  cypress: 0.72,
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
    if (td > params.leafDepth) continue
    if (sk.radius[i] > maxLeafBranchRadius) continue
    const p: Vec3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
    if (p[1] < minNodeY) continue

    // Clump foliage tightly on terminal twigs instead of filling inner branches evenly.
    let densityMul = 1
    if (!conifer && clump > 0) {
      if (td === 0) densityMul = 1 + 0.9 * clump
      else if (td === 1) densityMul = 1 + 0.15 * clump
      else densityMul = Math.max(0.12, (1 - 0.7 * clump) / (1 + (td - 1) * 0.6))
    }
    let cards = params.leafDensity * keep * densityMul

    const q = sk.parent[i]
    const along = normalize([p[0] - P[q * 3], p[1] - P[q * 3 + 1], p[2] - P[q * 3 + 2]])
    const rel: Vec3 = [(p[0] - cx) / R, (p[1] - cy) / H, (p[2] - cz) / R]
    const outward = normalize(rel)
    const depth = Math.min(1, Math.hypot(...rel))
    const vertGrad = Math.max(0, Math.min(1, (p[1] - extent.bottom) / Math.max(extent.height, 0.1)))

    // Per-twig bouquet phase so fanned cards form coherent 3D foliage tufts around each twig tip.
    const tuftPhase = rand() * Math.PI * 2
    const weepingTwig = !conifer && pendulous > 0.1 && along[1] < -0.2
    const lowEdge = liftedTrunk && p[1] < params.trunkHeight + size * 1.15
    let kCard = 0

    while (cards > 0) {
      if (cards < 1 && rand() > cards) break
      cards--
      const r3: Vec3 = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1]
      const fanAngle = tuftPhase + kCard * 2.39996 + (rand() - 0.5) * 0.55
      kCard++

      let axis: Vec3
      let normal: Vec3
      if (needle) {
        // Needle sprays follow horizontal boughs and face mostly up.
        axis = normalize([along[0] + r3[0] * 0.3, along[1] * 0.6 + r3[1] * 0.2, along[2] + r3[2] * 0.3])
        const up: Vec3 = [r3[0] * 0.5, 1, r3[2] * 0.5]
        normal = normalize(sub(up, scale(axis, dot(up, axis))))
      } else if (cypress) {
        // Cypress scale-leaf plumes sweep steeply upward and hug the narrow flame silhouette softly.
        axis = normalize([
          along[0] * 0.4 + outward[0] * 0.28 + Math.cos(fanAngle) * 0.22 + r3[0] * 0.15,
          Math.max(0.6, along[1] * 0.55 + 0.82) + r3[1] * 0.16,
          along[2] * 0.4 + outward[2] * 0.28 + Math.sin(fanAngle) * 0.22 + r3[2] * 0.15
        ])
        const rad: Vec3 = [outward[0] + r3[0] * 0.45, 0.25 + r3[1] * 0.25, outward[2] + r3[2] * 0.45]
        normal = normalize(sub(rad, scale(axis, dot(rad, axis))))
      } else if (weepingTwig) {
        // Weeping birch tips drape downward along their pendulous shoot.
        axis = normalize([
          along[0] * 0.75 + Math.cos(fanAngle) * 0.32 + r3[0] * 0.2,
          Math.min(-0.25, along[1] * 0.85 - 0.25) + r3[1] * 0.2,
          along[2] * 0.75 + Math.sin(fanAngle) * 0.32 + r3[2] * 0.2
        ])
        const r = normalize([
          outward[0] * 0.5 + rand() * 2 - 1,
          rand() * 2 - 1 + 0.35,
          outward[2] * 0.5 + rand() * 2 - 1
        ])
        normal = normalize(sub(r, scale(axis, dot(r, axis))))
      } else {
        // Broadleaf twig bouquet: fanned tightly in 3D around the twig tip with outward/upward bias.
        const spread = 0.58 - 0.2 * clump
        const yBias = lowEdge ? 0.35 : -0.06
        axis = normalize([
          outward[0] * 0.52 + along[0] * 0.55 + Math.cos(fanAngle) * spread + r3[0] * 0.32,
          outward[1] * 0.35 + along[1] * 0.45 + r3[1] * 0.48 + yBias,
          outward[2] * 0.52 + along[2] * 0.55 + Math.sin(fanAngle) * spread + r3[2] * 0.32
        ])
        const r = normalize([
          Math.cos(fanAngle + 1.2) * 0.65 + (rand() * 2 - 1) * 0.6,
          0.55 + (rand() * 2 - 1) * 0.65,
          Math.sin(fanAngle + 1.2) * 0.65 + (rand() * 2 - 1) * 0.6
        ])
        normal = normalize(sub(r, scale(axis, dot(r, axis))))
      }

      const side = normalize(cross(axis, normal))
      const h = size * (cypress ? 0.68 + 0.48 * rand() : 0.74 + 0.48 * rand())
      const w = h * aspect
      const startAlong = cypress ? -0.22 * h : needle ? -0.15 * h : (-0.22 + 0.16 * rand()) * h
      const jitterRad = !conifer ? h * (0.14 - 0.06 * clump) : h * 0.06
      const origin: Vec3 = [
        p[0] + axis[0] * startAlong + Math.cos(fanAngle) * jitterRad,
        p[1] + axis[1] * startAlong + (lowEdge ? Math.abs(r3[1]) * jitterRad : r3[1] * jitterRad * 0.5),
        p[2] + axis[2] * startAlong + Math.sin(fanAngle) * jitterRad
      ]

      // Lift any low-crown card cleanly above the pedestrian clear-trunk line.
      let liftY = 0
      if (liftedTrunk) {
        let lowestCorner = Infinity
        for (let corner = 0; corner < 4; corner++) {
          const u = corner === 1 || corner === 2 ? 1 : 0
          const v = corner >= 2 ? 1 : 0
          const x = (u - 0.5) * w
          const y = v * h
          const py = origin[1] + side[1] * x + axis[1] * y
          if (py < lowestCorner) lowestCorner = py
        }
        if (lowestCorner < minCardY) liftY = minCardY - lowestCorner
      }

      const vary = 1 + (rand() * 2 - 1) * params.leafColorVariation
      const warm = (rand() * 2 - 1) * params.leafColorVariation * 0.6
      // Richer canopy AO: deep shaded pockets around scaffold limbs, sunlit bright outer lobe crests.
      const ao = Math.min(1.06, 0.42 + 0.42 * depth ** 1.35 + 0.2 * vertGrad)
      const card = rand()
      const color: Vec3 = [base[0] * vary * ao * (1 + warm), base[1] * vary * ao, base[2] * vary * ao * (1 - warm)]

      // Conifer and cypress sprays get a second crossed card at 90° so tufts hold volume from every angle.
      for (const [cardSide, cardNormal] of conifer
        ? [
            [side, normal],
            [normal, side]
          ]
        : [[side, normal]]) {
        const v0 = out.positions.length / 3
        for (let corner = 0; corner < 4; corner++) {
          const u = corner === 1 || corner === 2 ? 1 : 0
          const v = corner >= 2 ? 1 : 0
          const x = (u - 0.5) * w
          const y = v * h
          const px = origin[0] + cardSide[0] * x + axis[0] * y
          const py = origin[1] + liftY + cardSide[1] * x + axis[1] * y
          const pz = origin[2] + cardSide[2] * x + axis[2] * y

          // Blend local twig-clump normals with macro crown normals so lobes and tufts shade as articulated masses.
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

          const wCard = 0.25
          const wLocal = needle ? 0.28 : cypress ? 0.48 : 0.42
          const wMacro = 1 - wCard - wLocal
          const nx = cardNormal[0] * wCard + lx * wLocal + sx * wMacro
          const ny = cardNormal[1] * wCard + ly * wLocal + sy * wMacro + 0.14
          const nz = cardNormal[2] * wCard + lz * wLocal + sz * wMacro
          const nl = Math.hypot(nx, ny, nz) || 1
          pushVertex(out, px, py, pz, nx / nl, ny / nl, nz / nl, u, v, color[0], color[1], color[2], card)
        }
        out.indices.push3(v0, v0 + 1, v0 + 2)
        out.indices.push3(v0, v0 + 2, v0 + 3)
      }
    }
  }
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]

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
