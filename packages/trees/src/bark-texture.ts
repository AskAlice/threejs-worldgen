import { mulberry32 } from 'threejs-scatter'
import { DEFAULT_TREE_PARAMS, type BarkStyle, type TreeParams } from './species.ts'
import { linearColor } from './tube-mesh.ts'

/** RGBA8 pixels of a seamlessly tileable procedural bark map (row 0 is v = 0). */
export interface BarkImage {
  /** RGBA, 4 bytes per pixel. */
  data: Uint8Array
  /** Width and height in pixels. */
  size: number
}

/**
 * GLB-ready PBR texture set for tree bark. All maps tile seamlessly in both U (around the trunk) and V (up the trunk).
 */
export interface BarkPBRTextures {
  /**
   * RGBA8 bark albedo detail. With `bakedColor: false` (default) RGB is normalised detail centred near 1.0 (designed
   * to multiply glTF `COLOR_0` vertex colours without double-darkening); with `bakedColor: true` it includes
   * `params.barkColor` in sRGB.
   */
  albedo: BarkImage
  /** Tangent-space OpenGL normal map (RGBA8, flat = 128, 128, 255). */
  normal: BarkImage
  /** glTF ORM-packed map (R = ambient occlusion, G = roughness, B = metallic = 0, A = 255). */
  metallicRoughness: BarkImage
  /** Bark style that was synthesised. */
  style: BarkStyle
}

/** Options of {@link drawBarkPBRTextures}. */
export interface BarkTextureOptions {
  /**
   * When `true`, bake `params.barkColor` into `albedo` (sRGB) for meshes without vertex colours. When `false`
   * (default), emit normalised detail (multiplied by linear vertex colours in glTF / Blender / three.js).
   */
  bakedColor?: boolean
}

const TAU = Math.PI * 2

/** Fast periodic 2D integer hash in [0, 1). Period (px, py) guarantees seamless tiling. */
function hash2P(ix: number, iy: number, px: number, py: number, seed: number): number {
  const x = ((ix % px) + px) % px
  const y = ((iy % py) + py) % py
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Smooth periodic 2D value noise on [0, 1]^2 with integer period (px, py). */
function noise2P(u: number, v: number, px: number, py: number, seed: number): number {
  const fx = u * px
  const fy = v * py
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const sx = tx * tx * (3 - 2 * tx)
  const sy = ty * ty * (3 - 2 * ty)
  const n00 = hash2P(x0, y0, px, py, seed)
  const n10 = hash2P(x0 + 1, y0, px, py, seed)
  const n01 = hash2P(x0, y0 + 1, px, py, seed)
  const n11 = hash2P(x0 + 1, y0 + 1, px, py, seed)
  const nx0 = n00 + (n10 - n00) * sx
  const nx1 = n01 + (n11 - n01) * sx
  return nx0 + (nx1 - nx0) * sy
}

/** Seamless multi-octave fBm on [0, 1]^2 in [0, 1]. */
function fbmP(u: number, v: number, px: number, py: number, octaves: number, seed: number): number {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let fx = px
  let fy = py
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2P(u, v, fx, fy, seed + o * 97)
    norm += amp
    amp *= 0.5
    fx *= 2
    fy *= 2
  }
  return sum / norm
}

/** Seamless ridged multifractal noise on [0, 1]^2 in [0, 1] (1 = sharp ridge crest, 0 = deep fissure). */
function ridgedP(u: number, v: number, px: number, py: number, octaves: number, seed: number): number {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let fx = px
  let fy = py
  for (let o = 0; o < octaves; o++) {
    const n = noise2P(u, v, fx, fy, seed + o * 131)
    const r = 1 - Math.abs(n * 2 - 1)
    sum += amp * r * r
    norm += amp
    amp *= 0.5
    fx *= 2
    fy *= 2
  }
  return sum / norm
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0 || 1))
  return t * t * (3 - 2 * t)
}
const linearToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(clamp01(c), 1 / 2.4) - 0.055)

interface Lenticel {
  u: number
  v: number
  halfW: number
  halfH: number
  dark: number
  curve: number
}

interface PeelPatch {
  u: number
  v: number
  halfW: number
  halfH: number
  warm: number
}

/** Resolves the effective bark style from tree params. */
export function resolveBarkStyle(params: Partial<TreeParams> = {}): BarkStyle {
  if (params.barkStyle) return params.barkStyle
  if ((params.barkMarks ?? 0) > 0.2) return 'birch'
  if (params.kind === 'palm' || params.kind === 'bamboo') return 'ringed'
  if ((params.barkContrast ?? DEFAULT_TREE_PARAMS.barkContrast) < 0.28) return 'smooth'
  return 'furrowed'
}

/**
 * Generates seamlessly tileable procedural PBR bark textures (albedo detail, tangent-space OpenGL normal map, and
 * glTF ORM metallic-roughness-occlusion map) tuned to `params`. Deterministic and zero-dependency, suitable for both
 * WebGPU runtime and glTF/GLB export.
 */
export function drawBarkPBRTextures(
  params: Partial<TreeParams> = {},
  size = 512,
  options: BarkTextureOptions = {}
): BarkPBRTextures {
  const p = { ...DEFAULT_TREE_PARAMS, ...params }
  const style = resolveBarkStyle(params)
  const contrast = clamp01(p.barkContrast)
  const marks = clamp01(p.barkMarks)
  const bakedColor = options.bakedColor ?? false
  const baseLin = linearColor(p.barkColor)

  const count = size * size
  const height = new Float32Array(count)
  const albedo = new Uint8Array(count * 4)
  const normal = new Uint8Array(count * 4)
  const orm = new Uint8Array(count * 4)

  const styleSeed =
    style === 'birch'
      ? 101
      : style === 'smooth'
        ? 203
        : style === 'fibrous'
          ? 307
          : style === 'plated'
            ? 409
            : style === 'ringed'
              ? 503
              : 607

  // Pre-generate deterministic horizontal birch lenticels and peeling papery patches (wrapped in U and V).
  const lenticels: Lenticel[] = []
  const peels: PeelPatch[] = []
  if (style === 'birch' || marks > 0.05) {
    const rand = mulberry32(0xb14c + Math.round(marks * 1000))
    const lenticelCount = Math.round(95 + marks * 140)
    for (let k = 0; k < lenticelCount; k++) {
      const major = rand() < 0.22
      lenticels.push({
        u: rand(),
        v: rand(),
        halfW: major ? 0.045 + rand() * 0.085 : 0.012 + rand() * 0.038,
        halfH: major ? 0.0045 + rand() * 0.0065 : 0.0018 + rand() * 0.0032,
        dark: major ? 0.72 + rand() * 0.24 : 0.48 + rand() * 0.35,
        curve: (rand() - 0.5) * 0.008
      })
    }
    const peelCount = Math.round(6 + marks * 10)
    for (let k = 0; k < peelCount; k++) {
      peels.push({
        u: rand(),
        v: rand(),
        halfW: 0.06 + rand() * 0.14,
        halfH: 0.014 + rand() * 0.026,
        warm: 0.55 + rand() * 0.45
      })
    }
  }

  // Wrap shortest signed distance on [0, 1) torus.
  const wrapDelta = (a: number, b: number) => {
    let d = a - b
    if (d > 0.5) d -= 1
    else if (d < -0.5) d += 1
    return d
  }

  const inv = 1 / size
  let normalStrength = 2.6

  for (let j = 0; j < size; j++) {
    const v = (j + 0.5) * inv
    for (let i = 0; i < size; i++) {
      const u = (i + 0.5) * inv
      const idx = j * size + i

      let h = 0.5
      let r = 1
      let g = 1
      let b = 1
      let ao = 1
      let rough = 0.88

      if (style === 'birch') {
        normalStrength = 1.6
        // Subtle horizontal papery grain & faint chalky tonal banding.
        const paper = fbmP(u, v, 4, 24, 4, styleSeed)
        const band = fbmP(u, v, 2, 10, 3, styleSeed + 41)
        const grain = fbmP(u, v, 24, 48, 2, styleSeed + 83)
        h = 0.58 + (paper - 0.5) * 0.2 + (band - 0.5) * 0.12 + (grain - 0.5) * 0.06

        // Chalky off-white papery base with gentle warm/cool cream variation.
        const tone = 0.94 + (band - 0.5) * 0.14 + (grain - 0.5) * 0.06
        r = tone * 1.01
        g = tone * 1.0
        b = tone * 0.97
        rough = 0.76 + (1 - paper) * 0.12
        ao = 0.94 + 0.06 * paper

        // Peeling papery horizontal strips revealing weathered tan-grey inner bark with ragged organic edges.
        for (let k = 0; k < peels.length; k++) {
          const pl = peels[k]
          const du = wrapDelta(u, pl.u)
          if (Math.abs(du) > pl.halfW * 1.35) continue
          const dv = wrapDelta(v, pl.v)
          if (Math.abs(dv) > pl.halfH * 1.8) continue
          const wobbleV = (noise2P(u, v, 16, 16, styleSeed + k * 13) - 0.5) * pl.halfH * 0.85
          const wobbleU = (noise2P(u, v, 12, 32, styleSeed + k * 29) - 0.5) * pl.halfW * 0.45
          const nu = (du + wobbleU) / pl.halfW
          const nv = (dv + wobbleV) / pl.halfH
          const edge = Math.max(Math.abs(nu), Math.abs(nv) / Math.max(0.18, 1 - 0.4 * nu * nu))
          if (edge < 1.15) {
            const inside = (1 - smoothstep(0.55, 1.0, edge)) * 0.78
            const rim = smoothstep(0.7, 0.94, edge) * (1 - smoothstep(0.94, 1.14, edge))
            const fiber = 0.85 + 0.3 * fbmP(u, v, 12, 40, 2, styleSeed + k * 7)
            // Muted weathered cinnamon-grey inner bark, bright papery lip on rim.
            const innerR = (0.62 * pl.warm + 0.2) * fiber
            const innerG = (0.5 * pl.warm + 0.18) * fiber
            const innerB = (0.4 * pl.warm + 0.15) * fiber
            r = r * (1 - inside) + innerR * inside + rim * 0.06
            g = g * (1 - inside) + innerG * inside + rim * 0.055
            b = b * (1 - inside) + innerB * inside + rim * 0.05
            h = h - inside * 0.2 + rim * 0.12
            rough = rough * (1 - inside) + 0.91 * inside
            ao = Math.min(ao, 1 - inside * 0.26)
          }
        }

        // Crisp dark charcoal-brown horizontal lenticels (iconic birch markings).
        let lenticelMask = 0
        let lenticelHalo = 0
        for (let k = 0; k < lenticels.length; k++) {
          const le = lenticels[k]
          const du = wrapDelta(u, le.u)
          if (Math.abs(du) > le.halfW * 1.2) continue
          const dv = wrapDelta(v, le.v) - le.curve * (du / le.halfW)
          if (Math.abs(dv) > le.halfH * 2.2) continue
          const nu = du / le.halfW
          const taper = Math.sqrt(Math.max(0, 1 - nu * nu))
          if (taper <= 1e-4) continue
          const nv = Math.abs(dv) / (le.halfH * taper)
          if (nv < 1.8) {
            const m = (1 - smoothstep(0.42, 1.0, nv)) * le.dark
            const halo = (1 - smoothstep(0.75, 1.75, nv)) * le.dark * 0.45
            if (m > lenticelMask) lenticelMask = m
            if (halo > lenticelHalo) lenticelHalo = halo
          }
        }
        // Subtle warm brownish collar around each dark charcoal lenticel.
        if (lenticelHalo > 0) {
          r *= 1 - lenticelHalo * 0.22
          g *= 1 - lenticelHalo * 0.3
          b *= 1 - lenticelHalo * 0.38
        }
        if (lenticelMask > 0) {
          const dark = lenticelMask * (0.65 + 0.35 * marks)
          r = r * (1 - dark) + 0.13 * dark
          g = g * (1 - dark) + 0.11 * dark
          b = b * (1 - dark) + 0.1 * dark
          h -= dark * 0.26
          rough = Math.min(0.96, rough + dark * 0.16)
          ao = Math.min(ao, 1 - dark * 0.42)
        }
      } else if (style === 'smooth') {
        normalStrength = 1.5
        // Beech-like smooth grey bark: gentle mottled lichen/cortex patches + faint horizontal growth creases.
        const mottle = fbmP(u, v, 5, 5, 4, styleSeed)
        const crease = ridgedP(u, v, 3, 18, 3, styleSeed + 29)
        const micro = fbmP(u, v, 24, 24, 3, styleSeed + 71)
        const creaseDip = smoothstep(0.7, 0.96, crease)
        h = 0.55 + (mottle - 0.5) * 0.18 - creaseDip * 0.16 + (micro - 0.5) * 0.1
        const tone = 0.88 + mottle * 0.24 - creaseDip * 0.18 + (micro - 0.5) * 0.08
        // Slight mossy-olive tint in mottled pockets.
        const lichen = smoothstep(0.62, 0.86, mottle) * 0.12
        r = tone * (1 - lichen * 0.3)
        g = tone * (1 + lichen * 0.25)
        b = tone * (1 - lichen * 0.2)
        rough = 0.78 + creaseDip * 0.14 + (1 - mottle) * 0.06
        ao = 0.84 + 0.16 * (1 - creaseDip)
      } else if (style === 'fibrous') {
        normalStrength = 3.2
        // Cypress / redwood: long interlacing vertical stringy fibrous bark strips.
        const warpU = (fbmP(u, v, 4, 4, 3, styleSeed + 19) - 0.5) * 0.09
        const strands = ridgedP(u + warpU, v, 14, 3, 4, styleSeed)
        const fineFibers = fbmP(u + warpU * 0.5, v, 36, 8, 3, styleSeed + 53)
        const crossBreak = fbmP(u, v, 8, 12, 2, styleSeed + 89)
        const ridge = smoothstep(0.18, 0.82, strands * 0.78 + fineFibers * 0.22)
        h = 0.15 + ridge * 0.72 + (fineFibers - 0.5) * 0.16
        const depth = 0.48 + ridge * (0.62 + 0.12 * contrast)
        // Reddish-warm dark inner crevices, slightly silvered weathered ridge crests.
        const weather = smoothstep(0.6, 0.95, ridge) * (0.5 + 0.5 * crossBreak) * 0.14
        r = depth * (1.06 - weather * 0.15) + weather * 0.12
        g = depth * (0.95 + weather * 0.1) + weather * 0.11
        b = depth * (0.86 + weather * 0.25) + weather * 0.11
        rough = 0.94 - ridge * 0.12 + (1 - fineFibers) * 0.04
        ao = 0.5 + 0.5 * smoothstep(0.05, 0.65, ridge)
      } else if (style === 'plated') {
        normalStrength = 3.1
        // Conifer (pine/spruce/fir): overlapping scaly polygonal bark plates separated by deep reddish fissures.
        const warpU = (fbmP(u, v, 4, 4, 3, styleSeed + 17) - 0.5) * 0.07
        const warpV = (fbmP(u, v, 4, 4, 3, styleSeed + 43) - 0.5) * 0.05
        const vert = ridgedP(u + warpU, v + warpV, 9, 3, 3, styleSeed)
        const horiz = ridgedP(u + warpU, v + warpV, 4, 11, 2, styleSeed + 61)
        const plate = smoothstep(0.22, 0.68, Math.min(vert * 1.08, horiz * 1.15))
        const flake = fbmP(u, v, 20, 20, 3, styleSeed + 101)
        h = 0.14 + plate * 0.7 + (flake - 0.5) * 0.14
        const shade = 0.45 + plate * 0.68 + (flake - 0.5) * 0.14
        r = shade * (1.08 - plate * 0.06)
        g = shade * (0.96 + plate * 0.04)
        b = shade * (0.88 + plate * 0.1)
        rough = 0.95 - plate * 0.13 + (1 - flake) * 0.04
        ao = 0.46 + 0.54 * plate
      } else if (style === 'ringed') {
        normalStrength = 2.1
        // Palm / bamboo: horizontal annular leaf-scar rings + fine vertical vascular fibers.
        // Cosine puts a flat crest at v = 0 / 1 for smooth vertical tiling.
        const ringWave = Math.cos((v * 14 + (fbmP(u, v, 4, 4, 2, styleSeed) - 0.5) * 0.35) * TAU)
        const ring = smoothstep(-0.3, 0.65, ringWave)
        const fibers = fbmP(u, v, 32, 6, 3, styleSeed + 37)
        h = 0.35 + ring * 0.42 + (fibers - 0.5) * 0.18
        const shade = 0.76 + ring * 0.32 + (fibers - 0.5) * 0.14
        r = shade
        g = shade
        b = shade * 0.97
        rough = 0.88 - ring * 0.1 + (1 - fibers) * 0.06
        ao = 0.72 + 0.28 * ring
      } else {
        normalStrength = 2.4 + contrast * 1.4
        // Furrowed broadleaf bark (oak, maple, apple, etc.): braided diamond-pattern ridges & deep vertical fissures.
        const warpU = (fbmP(u, v, 4, 3, 3, styleSeed + 13) - 0.5) * 0.12
        const warpV = (fbmP(u, v, 4, 4, 2, styleSeed + 31) - 0.5) * 0.04
        // Periodic opposing sinusoidal braids weave diamond bark ridges while remaining 100% seamless in U and V.
        const braidShift = 0.065 * Math.sin(v * TAU * 2)
        const braidA = ridgedP(u + warpU + braidShift, v + warpV, 8, 3, 4, styleSeed)
        const braidB = ridgedP(u - warpU - braidShift, v - warpV, 8, 3, 4, styleSeed + 67)
        const primary = Math.max(braidA, braidB * 0.92)
        const crack = fbmP(u + warpU * 0.6, v, 20, 12, 3, styleSeed + 109)
        const micro = fbmP(u, v, 36, 36, 2, styleSeed + 149)
        const ridge = smoothstep(0.24 - contrast * 0.08, 0.78, primary * 0.82 + crack * 0.18)
        h = 0.1 + ridge * (0.58 + 0.3 * contrast) + (micro - 0.5) * 0.12

        // Dark shadowed fissures, lighter weathered grey-brown ridge tops, subtle lichen/bark-plate nuance.
        const lo = 0.56 - contrast * 0.24
        const hi = 1.06 + contrast * 0.14
        const shade = lo + (hi - lo) * ridge + (micro - 0.5) * 0.1
        const weather = smoothstep(0.68, 0.96, ridge) * smoothstep(0.55, 0.85, crack) * 0.12
        r = shade * (1.03 - weather * 0.1) + weather * 0.09
        g = shade * (1.0 + weather * 0.08) + weather * 0.1
        b = shade * (0.95 + weather * 0.18) + weather * 0.08
        rough = 0.96 - ridge * (0.1 + 0.08 * contrast) + (1 - micro) * 0.04
        ao = 0.48 + (0.52 - contrast * 0.08) * smoothstep(0.08, 0.72, ridge) + contrast * 0.08 * ridge
      }

      const o = idx * 4
      height[idx] = h
      if (bakedColor) {
        albedo[o] = Math.round(clamp01(linearToSrgb(baseLin[0] * r)) * 255)
        albedo[o + 1] = Math.round(clamp01(linearToSrgb(baseLin[1] * g)) * 255)
        albedo[o + 2] = Math.round(clamp01(linearToSrgb(baseLin[2] * b)) * 255)
      } else {
        // Detail multiplier centred around ~0.95..1.0 so COLOR_0 * baseColorTexture keeps true species albedo.
        albedo[o] = Math.round(clamp01(r) * 255)
        albedo[o + 1] = Math.round(clamp01(g) * 255)
        albedo[o + 2] = Math.round(clamp01(b) * 255)
      }
      albedo[o + 3] = 255

      orm[o] = Math.round(clamp01(ao) * 255)
      orm[o + 1] = Math.round(Math.min(0.97, Math.max(0.7, rough)) * 255)
      orm[o + 2] = 0
      orm[o + 3] = 255
    }
  }

  // Seamless tangent-space OpenGL normal map via toroidal Sobel gradients on the heightfield.
  const strength = normalStrength * (size / 256)
  for (let j = 0; j < size; j++) {
    const jm = ((j - 1 + size) % size) * size
    const j0 = j * size
    const jp = ((j + 1) % size) * size
    for (let i = 0; i < size; i++) {
      const im = (i - 1 + size) % size
      const ip = (i + 1) % size
      const dx =
        (height[jm + ip] +
          2 * height[j0 + ip] +
          height[jp + ip] -
          (height[jm + im] + 2 * height[j0 + im] + height[jp + im])) *
        0.25 *
        strength
      const dy =
        (height[jp + im] +
          2 * height[jp + i] +
          height[jp + ip] -
          (height[jm + im] + 2 * height[jm + i] + height[jm + ip])) *
        0.25 *
        strength
      const nx = -dx
      const ny = -dy
      const nz = 1
      const len = Math.hypot(nx, ny, nz) || 1
      const o = (j0 + i) * 4
      normal[o] = Math.round(clamp01((nx / len) * 0.5 + 0.5) * 255)
      normal[o + 1] = Math.round(clamp01((ny / len) * 0.5 + 0.5) * 255)
      normal[o + 2] = Math.round(clamp01((nz / len) * 0.5 + 0.5) * 255)
      normal[o + 3] = 255
    }
  }

  return {
    albedo: { data: albedo, size },
    normal: { data: normal, size },
    metallicRoughness: { data: orm, size },
    style
  }
}
