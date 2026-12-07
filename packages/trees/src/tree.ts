import type { Box3, BufferGeometry } from 'three/webgpu'
import { hash, mulberry32 } from 'threejs-scatter'
import { addLeafCards, addTreeFruit } from './leaves.ts'
import { growSkeleton, type TreeSkeleton } from './space-colonization.ts'
import { DEFAULT_TREE_PARAMS, type TreeParams } from './species.ts'
import {
  bezier,
  generateBamboo,
  generateCactus,
  generateFern,
  generateFlowers,
  generateLilyPads,
  generatePalm,
  generateReed,
  generateSucculent,
  generateTuft
} from './special.ts'
import { addTube, createArrays, linearColor, toGeometry, type MeshArrays, type Vec3 } from './tube-mesh.ts'

/** Geometry of one generated tree. Both parts carry position, normal, uv and colour (linear rgb) attributes. */
export interface TreeGeometry {
  /** Trunk, branches and roots (bark material). */
  trunk: BufferGeometry
  /** Leaf cards and fronds (leaf material), or `null` for leafless plants. */
  leaves: BufferGeometry | null
  /** Fruit, berries and flower heads (fruit material), or `null` when there are none. */
  fruit: BufferGeometry | null
  /** Bounds of both parts together. */
  bounds: Box3
}

/** Options of {@link generateTree}. */
export interface TreeDetailOptions {
  /**
   * 1 = full detail. Lower values (e.g. 0.4 for a mid-distance level) use fewer sides per branch, drop thin twigs and
   * place fewer, larger leaf cards, while keeping the same skeleton and silhouette.
   */
  detail?: number
  /**
   * Uniformly rescale the generated tree so its above-ground height (`bounds.max.y`) equals this target in metres
   * (e.g. `14` for a mature 14 m street tree). Keeps the trunk base anchored at `y = 0`.
   */
  height?: number
  /** Uniform scale multiplier applied after generation (and after `height`, if both are set). */
  scale?: number
}

/** Uniformly scales a {@link TreeGeometry} in place around the origin `(0, 0, 0)` and updates its bounds. */
export function scaleTreeGeometry(tree: TreeGeometry, factor: number): TreeGeometry {
  if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return tree
  for (const g of [tree.trunk, tree.leaves, tree.fruit]) {
    if (!g) continue
    const pos = g.getAttribute('position').array as Float32Array
    for (let i = 0; i < pos.length; i++) pos[i] *= factor
    g.getAttribute('position').needsUpdate = true
    g.computeBoundingBox()
    g.computeBoundingSphere()
  }
  const bounds = tree.trunk.boundingBox!.clone()
  if (tree.leaves) bounds.union(tree.leaves.boundingBox!)
  if (tree.fruit) bounds.union(tree.fruit.boundingBox!)
  tree.bounds.copy(bounds)
  return tree
}

/**
 * Generates a tree (or shrub, palm, cactus, fern, reed) from parameters and a seed. Deterministic: the same params and
 * seed always give the same geometry. Missing params come from {@link DEFAULT_TREE_PARAMS}; start from a preset in
 * `species` for a particular kind of tree.
 *
 * @example
 * ```ts
 * const { trunk, leaves } = generateTree(species.oak, 7)
 * scene.add(new Mesh(trunk, createBarkMaterial(species.oak)), new Mesh(leaves!, createLeafMaterial(species.oak)))
 * ```
 */
export function generateTree(params: Partial<TreeParams>, seed = 1, options: TreeDetailOptions = {}): TreeGeometry {
  return generateTreeLevels(params, seed, [options.detail ?? 1], options)[0]
}

/**
 * Generates the same tree at several detail levels (see {@link TreeDetailOptions.detail}), growing its skeleton only
 * once. Used for levels of detail: `generateTreeLevels(species.oak, 3, [1, 0.4])`.
 */
export function generateTreeLevels(
  params: Partial<TreeParams>,
  seed: number,
  details: readonly number[],
  options: Omit<TreeDetailOptions, 'detail'> = {}
): TreeGeometry[] {
  const p: TreeParams = { ...DEFAULT_TREE_PARAMS, ...params }
  const skeleton = p.kind === 'colonization' ? growSkeleton(p, mulberry32(hash(seed, 0x7ee5))) : null
  return details.map((d) => {
    const detail = Math.min(1, Math.max(0.05, d))
    // Separate streams so leaves never change the branch structure and vice versa.
    const rand = mulberry32(hash(seed, 0x7ee5))
    const leafRand = mulberry32(hash(seed, 0x1eaf))
    const trunk = createArrays()
    const leaves = createArrays()
    const fruit = createArrays()
    switch (p.kind) {
      case 'palm':
        generatePalm(p, rand, detail, trunk, leaves)
        break
      case 'cactus':
        generateCactus(p, rand, detail, trunk)
        break
      case 'fern':
        generateFern(p, rand, detail, trunk, leaves)
        break
      case 'reed':
        generateReed(p, rand, detail, trunk, leaves)
        break
      case 'flowers':
        generateFlowers(p, rand, detail, trunk, leaves, fruit)
        break
      case 'tuft':
        generateTuft(p, rand, detail, trunk, leaves)
        break
      case 'succulent':
        generateSucculent(p, rand, detail, trunk)
        break
      case 'bamboo':
        generateBamboo(p, rand, detail, trunk, leaves)
        break
      case 'lilyPad':
        generateLilyPads(p, rand, detail, trunk, fruit)
        break
      default: {
        addBranches(trunk, skeleton!, p, detail)
        if (p.propRoots > 0) addPropRoots(trunk, skeleton!, p, mulberry32(hash(seed, 0x9007)), detail)
        addLeafCards(leaves, skeleton!, p, leafRand, detail)
        addTreeFruit(fruit, skeleton!, p, mulberry32(hash(seed, 0xf401)), detail)
      }
    }
    const trunkGeometry = toGeometry(trunk)
    const leafGeometry = leaves.positions.length ? toGeometry(leaves) : null
    const fruitGeometry = fruit.positions.length ? toGeometry(fruit) : null
    const bounds = trunkGeometry.boundingBox!.clone()
    if (leafGeometry) bounds.union(leafGeometry.boundingBox!)
    if (fruitGeometry) bounds.union(fruitGeometry.boundingBox!)
    const built: TreeGeometry = { trunk: trunkGeometry, leaves: leafGeometry, fruit: fruitGeometry, bounds }
    let factor = 1
    if (options.height !== undefined && options.height > 0 && bounds.max.y > 1e-4)
      factor *= options.height / bounds.max.y
    if (options.scale !== undefined && options.scale > 0) factor *= options.scale
    return factor === 1 ? built : scaleTreeGeometry(built, factor)
  })
}

/**
 * Turns a skeleton into tapered tubes. Each node continues into its heaviest child; other children start new tubes
 * from inside the parent at their own radius. The trunk gets a root flare and optional buttress lobes.
 */
function addBranches(out: MeshArrays, sk: TreeSkeleton, p: TreeParams, detail: number) {
  const P = sk.positions
  const children: number[][] = Array.from({ length: sk.count }, () => [])
  for (let i = 1; i < sk.count; i++) children[sk.parent[i]].push(i)
  const main = children.map((c) => (c.length ? c.reduce((a, b) => (sk.tips[b] > sk.tips[a] ? b : a)) : -1))
  // Simplified levels drop twigs thinner than this; keep all outer twigs at high detail (>= 0.8) so foliage stays attached.
  const prune = detail >= 0.8 ? 0 : p.tipRadius * (1 + (1 - detail) * 5)
  const bark = linearColor(p.barkColor)
  const at = (i: number): Vec3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
  const trunkSegs =
    p.buttress > 0
      ? Math.max(20, Math.round(Math.max(p.radialSegments, 24) * (0.65 + 0.35 * detail)))
      : p.rootFlare > 0
        ? Math.max(10, Math.round(Math.max(p.radialSegments, 12) * (0.6 + 0.4 * detail)))
        : Math.max(3, Math.round(p.radialSegments * (0.45 + 0.55 * detail)))
  const lobePhase = (P[3] * 7.1 + P[5] * 3.3) % (Math.PI * 2)

  const queue: [from: number, first: number][] = [[-1, 0]]
  let chainIndex = 0
  while (queue.length) {
    const [from, first] = queue.pop()!
    if (sk.radius[first] < prune) continue
    const nodes = from >= 0 ? [from, first] : [first]
    let cur = first
    for (;;) {
      for (const c of children[cur]) if (c !== main[cur]) queue.push([cur, c])
      const next = main[cur]
      if (next < 0 || sk.radius[next] < prune) break
      nodes.push(next)
      cur = next
    }
    if (nodes.length < 2) continue
    const pts = nodes.map(at)
    const radii = nodes.map((n, k) => (k === 0 && from >= 0 ? sk.radius[nodes[1]] : sk.radius[n]))
    const isTrunk = chainIndex++ === 0
    let collarWeight = 0
    let collarRings = 0
    const base = sk.radius[0]
    if (isTrunk) {
      // Reach below the ground (hides the base on slopes) and smoothly subdivide the entire root-flare zone so
      // exponential trunk flares and buttress flutes have silky vertical curvature with no abrupt knee.
      const flareSpan = Math.max(1.2, base * 4.5 + 0.4)
      const subPts: Vec3[] = [[pts[0][0], pts[0][1] - 0.35, pts[0][2]], pts[0]]
      const subRadii: number[] = [radii[0], radii[0]]
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i]
        const b = pts[i + 1]
        const ra = radii[i]
        const rb = radii[i + 1]
        const subs = a[1] < flareSpan * 0.45 ? 4 : a[1] < flareSpan ? 2 : 1
        for (let step = 1; step <= subs; step++) {
          const t = step / subs
          subPts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
          subRadii.push(ra + (rb - ra) * t)
        }
      }
      pts.length = 0
      pts.push(...subPts)
      radii.length = 0
      radii.push(...subRadii)
    } else {
      // Flared trunk-to-limb branch collar where child tubes meet parent stems, plus gentle terminal twig taper.
      const rParent = sk.radius[from]
      const rChild = radii[1]
      collarWeight = Math.min(1, rChild / Math.max(p.tipRadius * 3, 1e-4))
      if (collarWeight > 0) {
        const a0 = pts[0]
        const a1 = pts[1]
        const segLen = Math.hypot(a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2])
        radii[0] = Math.min(rParent * 0.96, rChild * (1 + 0.55 * collarWeight))
        if (detail >= 0.6 && rChild > p.tipRadius * 2.2 && segLen > 1e-4) {
          const tCollar = Math.min(0.45, Math.max(0.22, (rParent * 0.8 + rChild * 0.9) / segLen))
          pts.splice(1, 0, [
            a0[0] + (a1[0] - a0[0]) * tCollar,
            a0[1] + (a1[1] - a0[1]) * tCollar,
            a0[2] + (a1[2] - a0[2]) * tCollar
          ])
          radii.splice(1, 0, Math.min(rParent * 0.94, rChild * (1 + 0.34 * collarWeight)))
          radii[2] = Math.min(rParent * 0.92, rChild * (1 + 0.08 * collarWeight))
          collarRings = 2
        } else {
          collarRings = 1
        }
      }
      if (radii.length >= 3) radii[radii.length - 2] = Math.max(p.tipRadius * 0.7, radii[radii.length - 2] * 0.85)
    }
    const segments = isTrunk
      ? trunkSegs
      : Math.max(3, Math.round(p.radialSegments * Math.sqrt(radii[0] / Math.max(base, 1e-4)) * (0.45 + 0.55 * detail)))
    const shade = 0.88 + 0.12 * ((nodes[0] * 0.6180339) % 1)
    const flareH = base * 1.45 + 0.14
    const buttressH = base * 2.4 + 0.25
    addTube(out, pts, radii, {
      segments,
      // Side branches carry a random number so materials can break some off per instance; the trunk never breaks.
      card: isTrunk ? -1 : hash(first, 0xb4a7) / 4294967296,
      color: [bark[0] * shade, bark[1] * shade, bark[2] * shade],
      closeEnd: true,
      shape: isTrunk
        ? (_k, theta, q) => {
            const y = Math.max(0, q[1])
            const flare = 1 + p.rootFlare * Math.exp(-y / flareH)
            const shoulder =
              p.rootFlare > 0
                ? 1 +
                  0.14 *
                    p.rootFlare *
                    (0.5 + 0.5 * Math.cos(theta * 4 + lobePhase + 0.4 * Math.sin(theta * 2 - lobePhase))) *
                    Math.exp(-y / (flareH * 0.85))
                : 1
            const lobes =
              p.buttress > 0
                ? 1 +
                  p.buttress *
                    1.35 *
                    (0.86 + 0.14 * Math.sin(theta * 2 + lobePhase * 1.7)) *
                    Math.pow(0.5 + 0.5 * Math.cos(theta * 5 + lobePhase + 0.25 * Math.sin(theta * 2)), 2.4) *
                    Math.exp(-y / buttressH)
                : 1
            const bulge =
              (p.trunkBulge ?? 0) > 0
                ? 1 + p.trunkBulge! * Math.sin(Math.PI * Math.min(1, y / Math.max(p.trunkHeight, 0.5))) ** 1.3
                : 1
            return flare * shoulder * lobes * bulge
          }
        : collarRings > 0
          ? (k, theta) =>
              k <= collarRings
                ? 1 + 0.12 * collarWeight * (1 - k / (collarRings + 1)) * (0.5 + 0.5 * Math.cos(theta * 2))
                : 1
          : undefined,
      shade: isTrunk
        ? (_k, q) => {
            const y = Math.max(0, q[1])
            // Root-collar soil-splash & ground AO darkening near y = 0, plus dark fissured basal collar on birches.
            const collar = 0.56 + 0.44 * Math.min(1, y / 1.55)
            const birchBase = p.barkMarks > 0 ? 1 - p.barkMarks * 0.42 * Math.exp(-y / 0.6) : 1
            return collar * birchBase
          }
        : collarRings > 0
          ? (k) => (k === 0 ? 0.82 : k === 1 ? 0.92 : 1)
          : undefined,
      vertexShade:
        isTrunk && (p.buttress > 0 || p.rootFlare > 0.25)
          ? (_k, theta, q) => {
              const y = Math.max(0, q[1])
              const nearGround = Math.exp(-y / (buttressH * 0.7))
              if (nearGround < 0.02) return 1
              const crest =
                p.buttress > 0
                  ? 0.5 + 0.5 * Math.cos(theta * 5 + lobePhase + 0.25 * Math.sin(theta * 2))
                  : 0.5 + 0.5 * Math.cos(theta * 4 + lobePhase + 0.4 * Math.sin(theta * 2 - lobePhase))
              // Subtle ambient occlusion darkening in the concave valleys between root flares.
              return 1 - (1 - crest) * nearGround * (0.08 + 0.14 * p.buttress)
            }
          : undefined
    })
  }
}

/** Arching prop roots from the lower trunk into the ground (mangroves). */
function addPropRoots(out: MeshArrays, sk: TreeSkeleton, p: TreeParams, rand: () => number, detail: number) {
  const color = linearColor(p.barkColor).map((c) => c * 0.8) as Vec3
  const steps = Math.max(4, Math.round(10 * detail))
  for (let k = 0; k < p.propRoots; k++) {
    const a = (k / p.propRoots) * Math.PI * 2 + rand() * 0.5
    const y0 = p.trunkHeight * (0.25 + 0.5 * rand())
    // Start on the trunk: the first skeleton node at or above y0 on the root's main chain.
    let n = 0
    while (n + 1 < sk.count && sk.parent[n + 1] === n && sk.positions[n * 3 + 1] < y0) n++
    const start: Vec3 = [sk.positions[n * 3], sk.positions[n * 3 + 1], sk.positions[n * 3 + 2]]
    const reach = p.crownRadius * (0.35 + 0.35 * rand()) + y0 * 0.3
    const end: Vec3 = [start[0] + Math.cos(a) * reach, -0.4, start[2] + Math.sin(a) * reach]
    const ctrl: Vec3 = [start[0] + Math.cos(a) * reach * 0.45, start[1] + 0.35, start[2] + Math.sin(a) * reach * 0.45]
    const pts = bezier(start, ctrl, end, steps)
    const r0 = p.baseRadius * 0.32
    addTube(
      out,
      pts,
      pts.map((_, i) => r0 * (1 - 0.35 * (i / steps))),
      { segments: Math.max(3, Math.round(6 * detail)), color }
    )
  }
}
