/**
 * Unit primitives every prop is assembled from, as plain typed arrays (no three.js, so they run in
 * workers and tests). Each fits the box x, z ∈ [−0.5, 0.5], y ∈ [0, 1] (base at y = 0), so an instance
 * scale is simply (width, height, depth).
 */

/** Plain indexed triangle mesh. */
export interface MeshData {
  /** xyz per vertex. */
  position: Float32Array
  /** Unit normal per vertex. */
  normal: Float32Array
  /** uv per vertex. */
  uv: Float32Array
  /** Triangle indices (counter-clockwise from outside). */
  index: Uint32Array
}

/**
 * The primitive shapes. `cylinder3`/`cylinder5`/`cylinder6`/`cylinder8` are 3-, 5-, 6- and 8-sided prisms
 * (yield sign, hydrant nuts, hex bolts, stop sign); `taper` is a tapered pole shaft; `dome` is a hemisphere;
 * `visor` is a hollow tunnel hood; `ring8` is an octagonal frame; `bevel-box` is a chamfered box;
 * `u-channel` is a flanged steel sign post; `picket` is a dog-eared fence board; `foliage` is an organic bush cluster.
 */
export type ShapeId =
  | 'box'
  | 'cylinder'
  | 'cylinder3'
  | 'cylinder5'
  | 'cylinder6'
  | 'cylinder8'
  | 'sphere'
  | 'arch'
  | 'ring'
  | 'ring8'
  | 'wire'
  | 'taper'
  | 'dome'
  | 'visor'
  | 'bevel-box'
  | 'u-channel'
  | 'picket'
  | 'foliage'

/** Every shape id. */
export const SHAPES: readonly ShapeId[] = [
  'box',
  'cylinder',
  'cylinder3',
  'cylinder5',
  'cylinder6',
  'cylinder8',
  'sphere',
  'arch',
  'ring',
  'ring8',
  'wire',
  'taper',
  'dome',
  'visor',
  'bevel-box',
  'u-channel',
  'picket',
  'foliage'
]

class Builder {
  p: number[] = []
  n: number[] = []
  t: number[] = []
  i: number[] = []
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.p.push(x, y, z)
    this.n.push(nx, ny, nz)
    this.t.push(u, v)
    return this.p.length / 3 - 1
  }
  tri(a: number, b: number, c: number) {
    this.i.push(a, b, c)
  }
  /** Adds a flat-shaded convex polygon (counter-clockwise from outside), computing its face normal automatically. */
  flatPoly(pts: readonly [number, number, number][], uvs?: readonly [number, number][]) {
    if (pts.length < 3) return
    const ax = pts[1][0] - pts[0][0],
      ay = pts[1][1] - pts[0][1],
      az = pts[1][2] - pts[0][2]
    const bx = pts[2][0] - pts[0][0],
      by = pts[2][1] - pts[0][1],
      bz = pts[2][2] - pts[0][2]
    let nx = ay * bz - az * by,
      ny = az * bx - ax * bz,
      nz = ax * by - ay * bx
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l
    ny /= l
    nz /= l
    const base = this.p.length / 3
    for (let k = 0; k < pts.length; k++) {
      const [x, y, z] = pts[k]
      const uv = uvs ? uvs[k] : [x + 0.5, y]
      this.vertex(x, y, z, nx, ny, nz, uv[0], uv[1])
    }
    for (let k = 1; k < pts.length - 1; k++) this.tri(base, base + k, base + k + 1)
  }
  build(): MeshData {
    return {
      position: new Float32Array(this.p),
      normal: new Float32Array(this.n),
      uv: new Float32Array(this.t),
      index: new Uint32Array(this.i)
    }
  }
}

function box(): MeshData {
  const b = new Builder()
  // [normal, u axis, v axis] per face; the face centre is normal * 0.5 (then shifted up by 0.5).
  const faces: [number[], number[], number[]][] = [
    [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0]
    ],
    [
      [-1, 0, 0],
      [0, 0, 1],
      [0, 1, 0]
    ],
    [
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, -1]
    ],
    [
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1]
    ],
    [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0]
    ],
    [
      [0, 0, -1],
      [-1, 0, 0],
      [0, 1, 0]
    ]
  ]
  for (const [n, u, v] of faces) {
    const k = b.p.length / 3
    for (const [su, sv] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1]
    ]) {
      b.vertex(
        n[0] * 0.5 + u[0] * su * 0.5 + v[0] * sv * 0.5,
        0.5 + n[1] * 0.5 + u[1] * su * 0.5 + v[1] * sv * 0.5,
        n[2] * 0.5 + u[2] * su * 0.5 + v[2] * sv * 0.5,
        n[0],
        n[1],
        n[2],
        (su + 1) / 2,
        (sv + 1) / 2
      )
    }
    b.tri(k, k + 1, k + 2)
    b.tri(k, k + 2, k + 3)
  }
  return b.build()
}

/** Prism of `segments` sides (smooth normals above 8 sides), radius 0.5, y 0…1, with caps. */
function cylinder(segments: number, caps = true, inner = 0): MeshData {
  const b = new Builder()
  const smooth = segments > 8
  const side = (r: number, out: number) => {
    for (let s = 0; s < segments; s++) {
      const a0 = (s / segments) * Math.PI * 2,
        a1 = ((s + 1) / segments) * Math.PI * 2
      const am = (a0 + a1) / 2
      const k = b.p.length / 3
      for (const [a, y] of [
        [a0, 0],
        [a1, 0],
        [a1, 1],
        [a0, 1]
      ]) {
        const na = smooth ? a : am
        b.vertex(Math.sin(a) * r, y, Math.cos(a) * r, Math.sin(na) * out, 0, Math.cos(na) * out, a / (Math.PI * 2), y)
      }
      if (out > 0) {
        b.tri(k, k + 1, k + 2)
        b.tri(k, k + 2, k + 3)
      } else {
        b.tri(k, k + 2, k + 1)
        b.tri(k, k + 3, k + 2)
      }
    }
  }
  side(0.5, 1)
  if (inner > 0) side(inner, -1)
  if (caps) {
    for (const y of [0, 1]) {
      const ny = y ? 1 : -1
      if (inner > 0) {
        // Annulus between the walls.
        for (let s = 0; s < segments; s++) {
          const a0 = (s / segments) * Math.PI * 2,
            a1 = ((s + 1) / segments) * Math.PI * 2
          const k = b.p.length / 3
          for (const [a, r] of [
            [a0, inner],
            [a1, inner],
            [a1, 0.5],
            [a0, 0.5]
          ])
            b.vertex(Math.sin(a) * r, y, Math.cos(a) * r, 0, ny, 0, Math.sin(a) * r + 0.5, Math.cos(a) * r + 0.5)
          if (y) {
            b.tri(k, k + 2, k + 1)
            b.tri(k, k + 3, k + 2)
          } else {
            b.tri(k, k + 1, k + 2)
            b.tri(k, k + 2, k + 3)
          }
        }
        continue
      }
      const c = b.vertex(0, y, 0, 0, ny, 0, 0.5, 0.5)
      const ring: number[] = []
      for (let s = 0; s < segments; s++) {
        const a = (s / segments) * Math.PI * 2
        ring.push(
          b.vertex(Math.sin(a) * 0.5, y, Math.cos(a) * 0.5, 0, ny, 0, Math.sin(a) * 0.5 + 0.5, Math.cos(a) * 0.5 + 0.5)
        )
      }
      for (let s = 0; s < segments; s++) {
        const r0 = ring[s],
          r1 = ring[(s + 1) % segments]
        if (y) b.tri(c, r0, r1)
        else b.tri(c, r1, r0)
      }
    }
  }
  return b.build()
}

/** Tapered smooth cylinder: radius `r0` at y = 0 tapering to `r1` at y = 1, with caps. */
function taper(segments = 36, r0 = 0.5, r1 = 0.34): MeshData {
  const b = new Builder()
  const dr = r0 - r1
  const nl = Math.hypot(1, dr)
  const nh = 1 / nl,
    nv = dr / nl
  for (let s = 0; s < segments; s++) {
    const a0 = (s / segments) * Math.PI * 2,
      a1 = ((s + 1) / segments) * Math.PI * 2
    const k = b.p.length / 3
    for (const [a, y, r] of [
      [a0, 0, r0],
      [a1, 0, r0],
      [a1, 1, r1],
      [a0, 1, r1]
    ])
      b.vertex(Math.sin(a) * r, y, Math.cos(a) * r, Math.sin(a) * nh, nv, Math.cos(a) * nh, a / (Math.PI * 2), y)
    b.tri(k, k + 1, k + 2)
    b.tri(k, k + 2, k + 3)
  }
  for (const [y, r, ny] of [
    [0, r0, -1],
    [1, r1, 1]
  ]) {
    const c = b.vertex(0, y, 0, 0, ny, 0, 0.5, 0.5)
    const ring: number[] = []
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2
      ring.push(b.vertex(Math.sin(a) * r, y, Math.cos(a) * r, 0, ny, 0, Math.sin(a) * r + 0.5, Math.cos(a) * r + 0.5))
    }
    for (let s = 0; s < segments; s++) {
      const i0 = ring[s],
        i1 = ring[(s + 1) % segments]
      if (y) b.tri(c, i0, i1)
      else b.tri(c, i1, i0)
    }
  }
  return b.build()
}

function sphere(w = 36, h = 20): MeshData {
  const b = new Builder()
  for (let j = 0; j <= h; j++) {
    const v = j / h,
      phi = v * Math.PI
    for (let i = 0; i <= w; i++) {
      const u = i / w,
        th = u * Math.PI * 2
      const x = Math.sin(phi) * Math.sin(th),
        y = Math.cos(phi),
        z = Math.sin(phi) * Math.cos(th)
      b.vertex(x * 0.5, 0.5 + y * 0.5, z * 0.5, x, y, z, u, v)
    }
  }
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const a = j * (w + 1) + i,
        c = a + w + 1
      if (j > 0) b.tri(a, c, a + 1)
      if (j < h - 1) b.tri(a + 1, c, c + 1)
    }
  return b.build()
}

/** Smooth dome (half ellipsoid): radius 0.5 at y = 0 rising smoothly to apex y = 1, flat closed bottom. */
function dome(w = 36, h = 16): MeshData {
  const b = new Builder()
  for (let j = 0; j <= h; j++) {
    const v = j / h,
      phi = (1 - v) * (Math.PI / 2) // π/2 at apex (j=0) down to 0 at equator (j=h)
    const cy = Math.sin(phi),
      cr = Math.cos(phi)
    for (let i = 0; i <= w; i++) {
      const u = i / w,
        th = u * Math.PI * 2
      const x = cr * Math.sin(th) * 0.5,
        y = cy,
        z = cr * Math.cos(th) * 0.5
      // Gradient of (x/0.5)^2 + y^2 + (z/0.5)^2 = 1 is (4x, y, 4z).
      const gx = 4 * x,
        gy = y,
        gz = 4 * z
      const gl = Math.hypot(gx, gy, gz) || 1
      // Centered planar UV so optical Fresnel lenses map concentrically around (0.5, 0.5) with no apex pinch.
      b.vertex(x, y, z, gx / gl, gy / gl, gz / gl, x + 0.5, z + 0.5)
    }
  }
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const a = j * (w + 1) + i,
        c = a + w + 1
      if (j > 0) b.tri(a, c, a + 1)
      b.tri(a + 1, c, c + 1)
    }
  // Flat bottom cap at y = 0.
  const center = b.vertex(0, 0, 0, 0, -1, 0, 0.5, 0.5)
  const ring: number[] = []
  for (let i = 0; i < w; i++) {
    const th = (i / w) * Math.PI * 2
    ring.push(
      b.vertex(Math.sin(th) * 0.5, 0, Math.cos(th) * 0.5, 0, -1, 0, Math.sin(th) * 0.5 + 0.5, Math.cos(th) * 0.5 + 0.5)
    )
  }
  for (let i = 0; i < w; i++) b.tri(center, ring[(i + 1) % w], ring[i])
  return b.build()
}

/** Half cylinder along z: a semi-ellipse in x (−0.5…0.5) and y (0…1), z −0.5…0.5, with end caps (mailbox tops). */
function arch(segments = 32): MeshData {
  const b = new Builder()
  const pt = (s: number) => {
    const a = (s / segments) * Math.PI
    return [Math.cos(a) * 0.5, Math.sin(a), Math.cos(a), Math.sin(a) * 0.5] // x, y, normal (unnormalised ellipse)
  }
  for (let s = 0; s < segments; s++) {
    const k = b.p.length / 3
    for (const [ss, z] of [
      [s, 0.5],
      [s + 1, 0.5],
      [s + 1, -0.5],
      [s, -0.5]
    ] as const) {
      const [x, y, nx, ny] = pt(ss)
      const l = Math.hypot(nx, ny)
      b.vertex(x, y, z, nx / l, ny / l, 0, ss / segments, z + 0.5)
    }
    b.tri(k, k + 2, k + 1)
    b.tri(k, k + 3, k + 2)
  }
  for (const z of [0.5, -0.5]) {
    const c = b.vertex(0, 0, z, 0, 0, Math.sign(z), 0.5, 0)
    const ring: number[] = []
    for (let s = 0; s <= segments; s++) {
      const [x, y] = pt(s)
      ring.push(b.vertex(x, y, z, 0, 0, Math.sign(z), x + 0.5, y))
    }
    for (let s = 0; s < segments; s++) {
      if (z > 0) b.tri(c, ring[s], ring[s + 1])
      else b.tri(c, ring[s + 1], ring[s])
    }
  }
  // Flat bottom.
  const k = b.p.length / 3
  for (const [x, z] of [
    [-0.5, 0.5],
    [0.5, 0.5],
    [0.5, -0.5],
    [-0.5, -0.5]
  ])
    b.vertex(x, 0, z, 0, -1, 0, x + 0.5, z + 0.5)
  b.tri(k, k + 2, k + 1)
  b.tri(k, k + 3, k + 2)
  return b.build()
}

/**
 * Hollow 250° MUTCD cutaway tunnel visor along +z (traffic-light sun hood): open circular hood centered
 * at (0, 0.5, z) wrapping from −35° to 215°, projecting furthest at the top (z = 0.5) and angling smoothly
 * back toward the lower cheeks (z = −0.10), open at the bottom for drainage.
 */
function visor(segments = 28): MeshData {
  const b = new Builder()
  const aStart = (-35 * Math.PI) / 180
  const aEnd = (215 * Math.PI) / 180
  const sinMin = Math.sin(aStart)
  const rOut = 0.5
  const rIn = 0.435

  const ringPt = (s: number, r: number, sign: number): [number, number, number, number] => {
    const a = aStart + (s / segments) * (aEnd - aStart)
    const ca = Math.cos(a),
      sa = Math.sin(a)
    return [ca * r, 0.5 + sa * r, ca * sign, sa * sign]
  }
  const zFront = (s: number) => {
    const a = aStart + (s / segments) * (aEnd - aStart)
    const hFrac = Math.max(0, Math.min(1, (Math.sin(a) - sinMin) / (1 - sinMin)))
    return -0.1 + 0.6 * Math.pow(hFrac, 0.72)
  }
  const zBack = -0.5

  for (let s = 0; s < segments; s++) {
    const [ox0, oy0, onx0, ony0] = ringPt(s, rOut, 1)
    const [ox1, oy1, onx1, ony1] = ringPt(s + 1, rOut, 1)
    const [ix0, iy0, inx0, iny0] = ringPt(s, rIn, -1)
    const [ix1, iy1, inx1, iny1] = ringPt(s + 1, rIn, -1)
    const zf0 = zFront(s),
      zf1 = zFront(s + 1)

    // Outer smooth curved wall (outward normal).
    let k = b.p.length / 3
    b.vertex(ox0, oy0, zBack, onx0, ony0, 0, s / segments, 0)
    b.vertex(ox1, oy1, zBack, onx1, ony1, 0, (s + 1) / segments, 0)
    b.vertex(ox1, oy1, zf1, onx1, ony1, 0, (s + 1) / segments, 1)
    b.vertex(ox0, oy0, zf0, onx0, ony0, 0, s / segments, 1)
    b.tri(k, k + 1, k + 2)
    b.tri(k, k + 2, k + 3)

    // Inner smooth curved wall (inward normal toward lens axis).
    k = b.p.length / 3
    b.vertex(ix0, iy0, zBack, inx0, iny0, 0, s / segments, 0)
    b.vertex(ix1, iy1, zBack, inx1, iny1, 0, (s + 1) / segments, 0)
    b.vertex(ix1, iy1, zf1, inx1, iny1, 0, (s + 1) / segments, 1)
    b.vertex(ix0, iy0, zf0, inx0, iny0, 0, s / segments, 1)
    b.tri(k, k + 2, k + 1)
    b.tri(k, k + 3, k + 2)

    // Front angled rim lip (+z outward).
    b.flatPoly([
      [ox0, oy0, zf0],
      [ox1, oy1, zf1],
      [ix1, iy1, zf1],
      [ix0, iy0, zf0]
    ])
    // Back flat rim lip at z = -0.5 (-z outward).
    b.flatPoly([
      [ox1, oy1, zBack],
      [ox0, oy0, zBack],
      [ix0, iy0, zBack],
      [ix1, iy1, zBack]
    ])
  }
  // End-cap plates at s = 0 (lower right) and s = segments (lower left).
  const [ox0, oy0] = ringPt(0, rOut, 1)
  const [ix0, iy0] = ringPt(0, rIn, -1)
  const zf0 = zFront(0)
  b.flatPoly([
    [ox0, oy0, zBack],
    [ox0, oy0, zf0],
    [ix0, iy0, zf0],
    [ix0, iy0, zBack]
  ])
  const [oxN, oyN] = ringPt(segments, rOut, 1)
  const [ixN, iyN] = ringPt(segments, rIn, -1)
  const zfN = zFront(segments)
  b.flatPoly([
    [oxN, oyN, zBack],
    [ixN, iyN, zBack],
    [ixN, iyN, zfN],
    [oxN, oyN, zfN]
  ])
  return b.build()
}

/** Chamfered box inside x, z ∈ [−0.5, 0.5], y ∈ [0, 1] with crisp flat-shaded bevelled edges and corners. */
function bevelBox(c = 0.08): MeshData {
  const b = new Builder()
  const h = 0.5 - c // inner half-extent in x, z
  const y0 = c,
    y1 = 1 - c // inner y bounds

  // 6 main faces.
  b.flatPoly([
    [-h, y0, 0.5],
    [h, y0, 0.5],
    [h, y1, 0.5],
    [-h, y1, 0.5]
  ]) // +z
  b.flatPoly([
    [h, y0, -0.5],
    [-h, y0, -0.5],
    [-h, y1, -0.5],
    [h, y1, -0.5]
  ]) // -z
  b.flatPoly([
    [0.5, y0, h],
    [0.5, y0, -h],
    [0.5, y1, -h],
    [0.5, y1, h]
  ]) // +x
  b.flatPoly([
    [-0.5, y0, -h],
    [-0.5, y0, h],
    [-0.5, y1, h],
    [-0.5, y1, -h]
  ]) // -x
  b.flatPoly([
    [-h, 1, h],
    [h, 1, h],
    [h, 1, -h],
    [-h, 1, -h]
  ]) // +y
  b.flatPoly([
    [-h, 0, -h],
    [h, 0, -h],
    [h, 0, h],
    [-h, 0, h]
  ]) // -y

  // 4 vertical corner edge bevels.
  b.flatPoly([
    [h, y0, 0.5],
    [0.5, y0, h],
    [0.5, y1, h],
    [h, y1, 0.5]
  ])
  b.flatPoly([
    [0.5, y0, -h],
    [h, y0, -0.5],
    [h, y1, -0.5],
    [0.5, y1, -h]
  ])
  b.flatPoly([
    [-h, y0, -0.5],
    [-0.5, y0, -h],
    [-0.5, y1, -h],
    [-h, y1, -0.5]
  ])
  b.flatPoly([
    [-0.5, y0, h],
    [-h, y0, 0.5],
    [-h, y1, 0.5],
    [-0.5, y1, h]
  ])

  // 4 top horizontal edge bevels.
  b.flatPoly([
    [-h, y1, 0.5],
    [h, y1, 0.5],
    [h, 1, h],
    [-h, 1, h]
  ])
  b.flatPoly([
    [0.5, y1, h],
    [0.5, y1, -h],
    [h, 1, -h],
    [h, 1, h]
  ])
  b.flatPoly([
    [h, y1, -0.5],
    [-h, y1, -0.5],
    [-h, 1, -h],
    [h, 1, -h]
  ])
  b.flatPoly([
    [-0.5, y1, -h],
    [-0.5, y1, h],
    [-h, 1, h],
    [-h, 1, -h]
  ])

  // 4 bottom horizontal edge bevels.
  b.flatPoly([
    [-h, 0, h],
    [h, 0, h],
    [h, y0, 0.5],
    [-h, y0, 0.5]
  ])
  b.flatPoly([
    [h, 0, h],
    [h, 0, -h],
    [0.5, y0, -h],
    [0.5, y0, h]
  ])
  b.flatPoly([
    [h, 0, -h],
    [-h, 0, -h],
    [-h, y0, -0.5],
    [h, y0, -0.5]
  ])
  b.flatPoly([
    [-h, 0, -h],
    [-h, 0, h],
    [-0.5, y0, h],
    [-0.5, y0, -h]
  ])

  // 8 triangular corner bevels (top 4, bottom 4).
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const top: [number, number, number][] = [
        [sx * h, 1, sz * h],
        [sx * h, y1, sz * 0.5],
        [sx * 0.5, y1, sz * h]
      ]
      b.flatPoly(sx * sz > 0 ? top : [top[0], top[2], top[1]])
      const bot: [number, number, number][] = [
        [sx * h, 0, sz * h],
        [sx * 0.5, y0, sz * h],
        [sx * h, y0, sz * 0.5]
      ]
      b.flatPoly(sx * sz > 0 ? bot : [bot[0], bot[2], bot[1]])
    }
  }
  return b.build()
}

/** Flanged steel U-channel post cross-section extruded along y ∈ [0, 1], open channel facing +z. */
function uChannel(): MeshData {
  const b = new Builder()
  // Counter-clockwise 2D profile in XZ when viewed from +y (so outward side normals point away from material).
  // Web sits along -z (back), side legs run to +z, outer flanges flare to ±0.5.
  const profile: [number, number][] = [
    [-0.5, 0.5], // left flange front-outer
    [-0.22, 0.5], // left inner corner front
    [-0.22, -0.28], // left inner corner back
    [0.22, -0.28], // right inner corner back
    [0.22, 0.5], // right inner corner front
    [0.5, 0.5], // right flange front-outer
    [0.5, 0.28], // right flange back-outer
    [0.36, 0.28], // right outer leg front
    [0.36, -0.5], // right outer leg back
    [-0.36, -0.5], // left outer leg back
    [-0.36, 0.28], // left outer leg front
    [-0.5, 0.28] // left flange back-outer
  ]
  const n = profile.length
  for (let i = 0; i < n; i++) {
    const [x0, z0] = profile[i],
      [x1, z1] = profile[(i + 1) % n]
    b.flatPoly([
      [x0, 0, z0],
      [x1, 0, z1],
      [x1, 1, z1],
      [x0, 1, z0]
    ])
  }
  // Top and bottom caps decomposed into 5 non-overlapping rectangles covering the exact U-channel section.
  const rects: [number, number, number, number][] = [
    [-0.5, 0.28, -0.22, 0.5], // left flange
    [0.22, 0.28, 0.5, 0.5], // right flange
    [-0.36, -0.28, -0.22, 0.28], // left leg
    [0.22, -0.28, 0.36, 0.28], // right leg
    [-0.36, -0.5, 0.36, -0.28] // back web
  ]
  for (const [x0, z0, x1, z1] of rects) {
    b.flatPoly([
      [x0, 1, z1],
      [x1, 1, z1],
      [x1, 1, z0],
      [x0, 1, z0]
    ])
    b.flatPoly([
      [x0, 0, z0],
      [x1, 0, z0],
      [x1, 0, z1],
      [x0, 0, z1]
    ])
  }
  return b.build()
}

/** Dog-eared / chamfered wooden fence picket board: flat base y = 0, clipped gable/dog-ear top y = 0.88…1.0. */
function picket(): MeshData {
  const b = new Builder()
  const shoulder = 0.88,
    tipW = 0.22
  // 2D silhouette in XY (counter-clockwise facing +z).
  const poly: [number, number][] = [
    [-0.5, 0],
    [0.5, 0],
    [0.5, shoulder],
    [tipW, 1],
    [-tipW, 1],
    [-0.5, shoulder]
  ]
  // Front (+z) and back (-z) faces.
  b.flatPoly(poly.map(([x, y]) => [x, y, 0.5] as [number, number, number]))
  b.flatPoly([...poly].reverse().map(([x, y]) => [x, y, -0.5] as [number, number, number]))
  // Perimeter edge strips.
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i],
      [x1, y1] = poly[(i + 1) % poly.length]
    b.flatPoly([
      [x0, y0, -0.5],
      [x1, y1, -0.5],
      [x1, y1, 0.5],
      [x0, y0, 0.5]
    ])
  }
  return b.build()
}

/**
 * Organic bumpy multi-lobe foliage cluster inside the unit box x, z ∈ [−0.5, 0.5], y ∈ [0, 1],
 * with recomputed smooth outward vertex normals for hedges, shrubs, and garden plantings.
 */
function foliage(w = 18, h = 12): MeshData {
  const verts: [number, number, number][] = []
  const uvs: [number, number][] = []
  const radii: number[] = []
  // Evaluate smooth multi-frequency organic displacement on the unit sphere, then normalize to fit inside 0.5.
  let maxR = 0
  const dirs: [number, number, number][] = []
  for (let j = 0; j <= h; j++) {
    const v = j / h,
      phi = v * Math.PI
    for (let i = 0; i <= w; i++) {
      const u = i / w,
        th = u * Math.PI * 2
      const dx = Math.sin(phi) * Math.sin(th),
        dy = Math.cos(phi),
        dz = Math.sin(phi) * Math.cos(th)
      dirs.push([dx, dy, dz])
      uvs.push([u, v])
      const lobe =
        1 +
        0.13 * Math.sin(dx * 5.2 + dy * 3.7) * Math.cos(dz * 4.8) +
        0.09 * Math.cos(dx * 8.5 - dz * 7.1 + dy * 4.3) +
        0.06 * Math.sin(dy * 9.3 + dx * 6.4 - dz * 5.9)
      radii.push(lobe)
      if (lobe > maxR) maxR = lobe
    }
  }
  const scale = 0.495 / maxR
  for (let k = 0; k < dirs.length; k++) {
    const [dx, dy, dz] = dirs[k]
    const r = radii[k] * scale
    verts.push([dx * r, 0.5 + dy * r, dz * r])
  }
  const idx: number[] = []
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const a = j * (w + 1) + i,
        c = a + w + 1
      if (j > 0) idx.push(a, c, a + 1)
      if (j < h - 1) idx.push(a + 1, c, c + 1)
    }
  // Accumulate area-weighted face normals, stitching the u = 0 / u = 1 seam and poles.
  const nx = new Float64Array(verts.length)
  const ny = new Float64Array(verts.length)
  const nz = new Float64Array(verts.length)
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t],
      b0 = idx[t + 1],
      c = idx[t + 2]
    const pa = verts[a],
      pb = verts[b0],
      pc = verts[c]
    const e1x = pb[0] - pa[0],
      e1y = pb[1] - pa[1],
      e1z = pb[2] - pa[2]
    const e2x = pc[0] - pa[0],
      e2y = pc[1] - pa[1],
      e2z = pc[2] - pa[2]
    const fnx = e1y * e2z - e1z * e2y,
      fny = e1z * e2x - e1x * e2z,
      fnz = e1x * e2y - e1y * e2x
    for (const k of [a, b0, c]) {
      nx[k] += fnx
      ny[k] += fny
      nz[k] += fnz
    }
  }
  // Merge seam normals along i = 0 and i = w, and average north/south poles.
  for (let j = 0; j <= h; j++) {
    const k0 = j * (w + 1),
      kw = k0 + w
    const sx = nx[k0] + nx[kw],
      sy = ny[k0] + ny[kw],
      sz = nz[k0] + nz[kw]
    nx[k0] = nx[kw] = sx
    ny[k0] = ny[kw] = sy
    nz[k0] = nz[kw] = sz
  }
  for (const j of [0, h]) {
    let sx = 0,
      sy = 0,
      sz = 0
    for (let i = 0; i <= w; i++) {
      const k = j * (w + 1) + i
      sx += nx[k]
      sy += ny[k]
      sz += nz[k]
    }
    for (let i = 0; i <= w; i++) {
      const k = j * (w + 1) + i
      nx[k] = sx
      ny[k] = sy
      nz[k] = sz
    }
  }
  const b = new Builder()
  for (let k = 0; k < verts.length; k++) {
    const l = Math.hypot(nx[k], ny[k], nz[k]) || 1
    b.vertex(verts[k][0], verts[k][1], verts[k][2], nx[k] / l, ny[k] / l, nz[k] / l, uvs[k][0], uvs[k][1])
  }
  for (let t = 0; t < idx.length; t += 3) b.tri(idx[t], idx[t + 1], idx[t + 2])
  return b.build()
}

const cache = new Map<ShapeId, MeshData>()

/** The unit mesh of a shape (built once, shared). */
export function shapeData(id: ShapeId): MeshData {
  let m = cache.get(id)
  if (!m) {
    switch (id) {
      case 'box':
        m = box()
        break
      case 'cylinder':
        m = cylinder(36)
        break
      case 'cylinder3':
        m = cylinder(3)
        break
      case 'cylinder5':
        m = cylinder(5)
        break
      case 'cylinder6':
        m = cylinder(6)
        break
      case 'cylinder8':
        m = cylinder(8)
        break
      case 'sphere':
        m = sphere()
        break
      case 'arch':
        m = arch()
        break
      case 'ring':
        m = cylinder(36, true, 0.4)
        break
      case 'ring8':
        m = cylinder(8, true, 0.455)
        break
      case 'wire':
        m = cylinder(4, false)
        break
      case 'taper':
        m = taper()
        break
      case 'dome':
        m = dome()
        break
      case 'visor':
        m = visor()
        break
      case 'bevel-box':
        m = bevelBox()
        break
      case 'u-channel':
        m = uChannel()
        break
      case 'picket':
        m = picket()
        break
      case 'foliage':
        m = foliage()
        break
    }
    cache.set(id, m)
  }
  return m
}
