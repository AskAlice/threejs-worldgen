/**
 * Exports trees (threejs-trees), cars (threejs-vehicles) and street props (threejs-props) as plain JSON meshes for
 * the Blender city street (ts_assets.py imports them).
 *
 *     node --conditions=worldgen-source scripts/blender/export_ts_assets.ts scripts/blender/assets
 *
 * Every mesh is already in Blender space (+z up, metres): position, normal, colour (linear rgb), uv (trees & props),
 * index, and a material key per triangle. Arrays are base64 of little-endian Float32 / Uint32.
 *
 * Axes. three.js is +y up. Cars: three (x, y, z) → Blender (z, x, y), so forward (+z) becomes +X. Props and trees:
 * three (x, y, z) → Blender (x, −z, y), so a prop's front (+z, towards the road) faces −Y.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three'
import { buildProp, shapeData, type PropKind } from 'threejs-props'
import { generateTree, getTreePBRMaterialData, streetTrees, type StreetTreeName } from 'threejs-trees'
import { FINISH, buildVehicle, rgb, type VehicleModel } from 'threejs-vehicles'

type Mesh = {
  name: string
  position: string
  normal?: string
  color: string
  uv?: string
  index: string
  mats: string[]
  tri: number[]
}

const b64 = (a: Float32Array | Uint32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')
const u8b64 = (a: Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/** Accumulates triangles with a material key each, in Blender space. */
class Acc {
  pos: number[] = []
  nor: number[] = []
  col: number[] = []
  uv: number[] = []
  idx: number[] = []
  mats: string[] = []
  tri: number[] = []
  toBlender: (v: Vector3) => [number, number, number]
  constructor(toBlender: (v: Vector3) => [number, number, number]) {
    this.toBlender = toBlender
  }
  mat(key: string) {
    let i = this.mats.indexOf(key)
    if (i < 0) i = this.mats.push(key) - 1
    return i
  }
  /** Adds an indexed mesh; `key(vertex)` picks each triangle's material from its first vertex. */
  add(
    pos: ArrayLike<number>,
    index: ArrayLike<number> | null,
    m: Matrix4,
    color: (i: number) => [number, number, number],
    key: (i: number) => string,
    uv?: ArrayLike<number>,
    normal?: ArrayLike<number>
  ) {
    const base = this.pos.length / 3
    const v = new Vector3()
    const nv = new Vector3()
    const nm = normal ? new Matrix3().getNormalMatrix(m) : null
    const n = pos.length / 3
    for (let i = 0; i < n; i++) {
      v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(m)
      this.pos.push(...this.toBlender(v))
      if (normal && nm) {
        nv.set(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]).applyMatrix3(nm)
        if (nv.lengthSq() > 1e-12) nv.normalize()
        else nv.set(0, 1, 0)
        this.nor.push(...this.toBlender(nv))
      }
      this.col.push(...color(i))
      if (uv) this.uv.push(uv[i * 2], uv[i * 2 + 1])
    }
    const ix = index ?? Array.from({ length: n }, (_, i) => i)
    for (let t = 0; t < ix.length; t += 3) {
      this.idx.push(base + ix[t], base + ix[t + 1], base + ix[t + 2])
      this.tri.push(this.mat(key(ix[t])))
    }
  }
  done(name: string): Mesh {
    return {
      name,
      position: b64(new Float32Array(this.pos)),
      ...(this.nor.length ? { normal: b64(new Float32Array(this.nor)) } : {}),
      color: b64(new Float32Array(this.col)),
      ...(this.uv.length ? { uv: b64(new Float32Array(this.uv)) } : {}),
      index: b64(new Uint32Array(this.idx)),
      mats: this.mats,
      tri: this.tri
    }
  }
}

const carAxes = (v: Vector3): [number, number, number] => [v.z, v.x, v.y]
const propAxes = (v: Vector3): [number, number, number] => [v.x, -v.z, v.y]

// ---- trees --------------------------------------------------------------------------------------------------------

const TREES: [string, StreetTreeName, number][] = [
  ['Tree Maple', 'maple', 11],
  ['Tree Oak', 'oak', 4],
  ['Tree Beech', 'beech', 9],
  ['Tree Birch', 'birch', 2],
  ['Tree Apple', 'apple', 5],
  ['Tree Cypress', 'cypress', 3]
]

function buildTrees() {
  const treeList: (Mesh & { leafShape: string; barkKey: string })[] = []
  const leaves: Record<
    string,
    {
      size: number
      rgba: string
      normal: string
      orm: string
      transmission: string
      transmissionFactor: number
      ior: number
      specularFactor: number
      normalScale: number
      alphaCutoff: number
      diffuseTransmission: {
        diffuseTransmissionFactor: number
        diffuseTransmissionColorFactor: [number, number, number]
      }
    }
  > = {}
  const barks: Record<
    string,
    {
      size: number
      rgba: string
      normal: string
      orm: string
      normalScale: number
      roughnessFactor: number
      metallicFactor: number
      occlusionStrength: number
    }
  > = {}

  const identity = new Matrix4()
  for (const [name, sp, seed] of TREES) {
    const params = streetTrees[sp]
    const g = generateTree(params, seed, { detail: 0.85, height: params.height })
    const acc = new Acc(propAxes)
    for (const [part, key] of [
      [g.trunk, 'bark'],
      [g.leaves, 'leaf'],
      [g.fruit, 'fruit']
    ] as const) {
      if (!part) continue
      const c = part.getAttribute('color').array
      const uv = part.getAttribute('uv').array
      const nor = part.getAttribute('normal').array
      acc.add(
        part.getAttribute('position').array,
        part.index?.array ?? null,
        identity,
        (i) => [c[i * 3], c[i * 3 + 1], c[i * 3 + 2]],
        () => key,
        uv,
        nor
      )
    }

    const pbr = getTreePBRMaterialData(params, { leafSize: 512, barkSize: 512 })
    const leafShape = pbr.leaves.leafShape
    const barkKey = sp

    if (!leaves[leafShape]) {
      leaves[leafShape] = {
        size: pbr.leaves.textures.albedo.size,
        rgba: u8b64(pbr.leaves.textures.albedo.data),
        normal: u8b64(pbr.leaves.textures.normal.data),
        orm: u8b64(pbr.leaves.textures.metallicRoughness.data),
        transmission: u8b64(pbr.leaves.textures.transmission.data),
        transmissionFactor: pbr.leaves.transmission.factor,
        ior: pbr.leaves.ior,
        specularFactor: pbr.leaves.specularFactor,
        normalScale: pbr.leaves.normalScale,
        alphaCutoff: pbr.leaves.alphaCutoff,
        diffuseTransmission: pbr.leaves.diffuseTransmission
      }
    }

    if (!barks[barkKey]) {
      barks[barkKey] = {
        size: pbr.bark.textures.albedo.size,
        rgba: u8b64(pbr.bark.textures.albedo.data),
        normal: u8b64(pbr.bark.textures.normal.data),
        orm: u8b64(pbr.bark.textures.metallicRoughness.data),
        normalScale: pbr.bark.normalScale,
        roughnessFactor: pbr.bark.roughnessFactor,
        metallicFactor: pbr.bark.metallicFactor,
        occlusionStrength: pbr.bark.occlusionStrength
      }
    }

    treeList.push({ ...acc.done(name), leafShape, barkKey })
  }

  return { trees: treeList, leaves, barks }
}

// ---- cars ---------------------------------------------------------------------------------------------------------

const CARS: [string, string, number][] = [
  ['Car Sedan', 'sedan', 3],
  ['Car Hatchback', 'hatchback', 8],
  ['Car SUV', 'suv', 5],
  ['Car Van', 'van', 2],
  ['Car Compact', 'compact', 6],
  ['Car Retro Wagon', 'retroWagon', 4],
  ['Car Vintage', 'vintage', 9],
  ['Car Sedan Two', 'sedan', 12]
]

/** Appends every part of `model` at every mount (shifted along vehicle +z by `zOffset`), tinted from its palette. */
function appendVehicleParts(acc: Acc, model: VehicleModel, seed: number, zOffset = 0) {
  const tint = rgb(model.palette[seed % model.palette.length])
  for (const part of model.parts) {
    const { position, normal, color, style: st, index } = part.mesh
    const key = (i: number) => {
      const [paint, glow, finish] = [st[i * 3], st[i * 3 + 1], st[i * 3 + 2]]
      if (glow > 0.5) return 'glow'
      const f = Math.round(finish)
      if (f === FINISH.glass) return 'glass'
      if (f === FINISH.chrome) return 'chrome'
      if (f === FINISH.brushed) return 'brushed'
      if (f === FINISH.rubber) return 'rubber'
      return paint > 0.5 ? 'paint' : 'plain'
    }
    const col = (i: number): [number, number, number] => {
      const p = st[i * 3]
      return [0, 1, 2].map((k) => color[i * 3 + k] * (1 - p) + tint[k] * p) as [number, number, number]
    }
    for (const mount of part.mounts) {
      const r = mount.rotation ?? [0, 0, 0]
      const m = new Matrix4().compose(
        new Vector3(mount.position[0], mount.position[1], mount.position[2] + zOffset),
        new Quaternion().setFromEuler(new Euler(r[0], r[1], r[2], 'YXZ')),
        new Vector3(1, 1, 1)
      )
      acc.add(position, index, m, col, key, undefined, normal)
    }
  }
}

/** A vehicle baked into one mesh: every part at every mount, painted parts tinted from the model's palette. */
function vehicle(name: string, model: VehicleModel, seed: number) {
  const acc = new Acc(carAxes)
  appendVehicleParts(acc, model, seed)
  return { ...acc.done(name), style: model.style, size: model.size }
}

const cars = () => CARS.map(([name, style, seed]) => vehicle(name, buildVehicle('car', { style }, seed), seed))

// ---- farm ---------------------------------------------------------------------------------------------------------

const TRACTORS: [string, Record<string, string>, number][] = [
  ['Tractor Cab', { cab: 'cab', implement: 'none' }, 3],
  ['Tractor Plough', { cab: 'cab', implement: 'plough' }, 7],
  ['Tractor Hay', { cab: 'rops', implement: 'trailer', load: 'hay' }, 11]
]

const tractors = () =>
  TRACTORS.map(([name, params, seed]) => {
    const model = buildVehicle('tractor', params, seed)
    const acc = new Acc(carAxes)
    appendVehicleParts(acc, model, seed)
    if (params.implement === 'trailer' && model.hitch?.coupling !== undefined) {
      const tr = buildVehicle('tractor', { ...params, piece: 'trailer' }, seed)
      appendVehicleParts(acc, tr, seed, model.hitch.coupling - (tr.hitch?.kingpin ?? 0))
    }
    return { ...acc.done(name), style: model.style, size: model.size }
  })

// ---- props --------------------------------------------------------------------------------------------------------

const PROPS: [string, PropKind, string, number, number?][] = [
  ['Fence Rail', 'fence', 'rail', 3, 3],
  ['Fence Picket', 'fence', 'picket', 4, 3],
  ['Traffic Light', 'traffic-light', 'mast', 1],
  ['Traffic Light Post', 'traffic-light', 'post', 1],
  ['Stop Sign', 'sign', 'stop', 1],
  ['Hydrant', 'hydrant', 'us', 1],
  ['Street Lamp', 'street-light', 'cobra', 2],
  ['Bench', 'bench', 'wood', 1],
  ['Bin', 'bin', 'metal', 1],
  ['Mailbox', 'mailbox-us', '', 1],
  ['Bus Stop', 'bus-stop', 'shelter', 1],
  ['Storm Drain', 'storm-drain', 'curb', 1],
  ['Storm Drain Grate', 'storm-drain', 'grate', 2],
  ['Manhole', 'manhole', 'iron', 1],
  ['Manhole Utility', 'manhole', 'utility', 2],
  ['Street Name Sign', 'street-name-sign', 'cross', 1],
  ['Speed Limit Sign', 'speed-limit-sign', '35', 1],
  ['Curbside Bin', 'curbside-bin', 'recycling', 1],
  ['Utility Pole', 'power-pole', 'transformer', 1],
  ['Hedge Block', 'hedge-block', 'trimmed', 1, 2.5],
  ['Garden Bed', 'garden-bed', 'stone', 2, 2.4]
]
const GLOWS = ['', 'glow_street', 'glow_red', 'glow_amber', 'glow_green']
const LENS_KEYS = new Set(['glow_red', 'glow_amber', 'glow_green', 'lens_off'])
const CAST_PAINT_KINDS = new Set<PropKind>(['hydrant', 'bench', 'bin', 'storm-drain', 'manhole'])
const SIGN_KINDS = new Set<PropKind>(['sign', 'speed-limit-sign', 'street-name-sign'])

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const lerp3 = (
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** Smooth deterministic low-frequency 3D field in [-1, 1] for organic height/wear modulation (zero high-freq camo). */
function field3(x: number, y: number, z: number): number {
  const a = Math.sin(x * 3.1 + y * 2.3 + z * 1.9) * Math.cos(y * 2.7 - z * 2.1 + 0.7)
  const b = Math.sin(x * 6.7 - z * 5.3 + 1.3) * Math.cos(x * 4.9 + y * 6.1 - 0.4)
  return a * 0.65 + b * 0.35
}

/** Computes GLB-surviving per-vertex linear weathering color (ground grime, crevice AO, subtle edge wear). */
function weatherPropVertex(
  baseLin: [number, number, number],
  kind: PropKind,
  key: string,
  bx: number,
  by: number,
  bz: number,
  nx: number,
  ny: number,
  nz: number
): [number, number, number] {
  if (LENS_KEYS.has(key) || key === 'glass' || key === 'glow_street' || key === 'lamp' || key === 'sign_paint') {
    return baseLin
  }
  let c: [number, number, number] = [baseLin[0], baseLin[1], baseLin[2]]
  const f = field3(bx, by, bz)

  // Subtle underside AO and top sky-exposure weathering (smooth, calm, physically motivated).
  const aoMul = nz < -0.25 ? 0.91 + 0.09 * clamp01((nz + 1) / 0.75) : 1.0
  const sunLift = nz > 0.55 && (key === 'cast_paint' || key === 'prop_paint' || key === 'wood') ? 1.035 : 1.0
  const tonal = aoMul * sunLift * (1 + f * 0.032)
  c = [c[0] * tonal, c[1] * tonal, c[2] * tonal]

  // Ground-contact splash & road-grime gradient (z = 0..0.34 m, organically modulated by f).
  const grimeTop = kind === 'hydrant' ? 0.26 : kind === 'fence' || kind === 'mailbox-us' ? 0.34 : 0.3
  const hNorm = clamp01((grimeTop + 0.055 * f - bz) / (grimeTop + 0.04))
  if (hNorm > 0) {
    const grimeStrength =
      kind === 'hydrant'
        ? 0.48
        : kind === 'fence' || kind === 'mailbox-us'
          ? 0.46
          : kind === 'street-light' || kind === 'traffic-light'
            ? 0.4
            : 0.34
    const dirtCol: [number, number, number] =
      key === 'wood' ? [0.036, 0.03, 0.024] : [0.052, 0.046, 0.038]
    c = lerp3(c, dirtCol, hNorm * hNorm * grimeStrength)
  }

  // Hydrant: crevice grime tucked under bonnet & mid flanges + subtle realistic edge wear/chipped paint on rims & ribs.
  if (kind === 'hydrant' && key === 'cast_paint') {
    const underBonnet = clamp01(1 - Math.abs(bz - 0.515) / 0.045) * (nz < 0.35 ? 1 : 0.3)
    const midBead = clamp01(1 - Math.abs(bz - 0.245) / 0.04)
    const seamGrime = Math.max(underBonnet * 0.36, midBead * 0.22)
    if (seamGrime > 0) c = lerp3(c, [0.036, 0.024, 0.019], seamGrime)
    // Physically anchored subtle chipped-paint / bare-iron wear along protruding flange rims, nozzle rims & cast ribs.
    const rHoriz = Math.hypot(bx, by)
    const onBonnetRim = clamp01(1 - Math.abs(bz - 0.55) / 0.03) * clamp01((rHoriz - 0.125) / 0.025)
    const onBaseRim = clamp01(1 - Math.abs(bz - 0.035) / 0.035) * clamp01((rHoriz - 0.155) / 0.03)
    const onNozzleEdge = clamp01((rHoriz - 0.165) / 0.05) * clamp01(1 - Math.abs(bz - 0.4) / 0.1)
    const edgeFactor = Math.max(onBonnetRim, onBaseRim, onNozzleEdge)
    const wearMask = edgeFactor * clamp01((f + 0.35) * 0.9)
    if (wearMask > 0.15) {
      // Subtle weathered rust-iron / dark-primer wear along exposed rims (never harsh black blotches).
      c = lerp3(c, [0.095, 0.058, 0.042], clamp01((wearMask - 0.15) * 0.55))
    }
  }

  // Street lamp & traffic light: subtle base oxidation/rust patina around anchor bolts & broad galvanized banding.
  if ((kind === 'street-light' || kind === 'traffic-light') && key === 'steel') {
    const boltBand = clamp01(1 - Math.abs(bz - 0.14) / 0.15)
    if (boltBand > 0) c = lerp3(c, [0.095, 0.068, 0.048], boltBand * (0.24 + 0.12 * clamp01(f + 0.5)))
    const shaftWave = 1 + 0.055 * Math.sin(bz * 1.45 + bx * 2.2)
    c = [c[0] * shaftWave, c[1] * shaftWave, c[2] * shaftWave]
  }

  // Mailbox: subtle top sun-fade on crown, darkened underside seam & faint hinge/lip edge wear.
  if (kind === 'mailbox-us' && key === 'prop_paint') {
    const lowerLip = clamp01(1 - Math.abs(bz - 1.04) / 0.07)
    if (lowerLip > 0) c = lerp3(c, [0.042, 0.036, 0.03], lowerLip * 0.28)
    const frontEdge = clamp01(((-by) - 0.29) / 0.06) * clamp01(f + 0.4)
    if (frontEdge > 0) c = lerp3(c, [0.085, 0.068, 0.055], frontEdge * 0.22)
  }

  return [clamp01(c[0]), clamp01(c[1]), clamp01(c[2])]
}

/** Subdivides a triangle in Blender space so per-vertex height/grime gradients interpolate smoothly on tall parts. */
function emitPropTri(
  acc: Acc,
  matIdx: number,
  kind: PropKind,
  key: string,
  baseLin: [number, number, number],
  v0: [number, number, number],
  v1: [number, number, number],
  v2: [number, number, number],
  n0: [number, number, number],
  n1: [number, number, number],
  n2: [number, number, number],
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
  useNativeUv: boolean,
  uvScale: number,
  horizWood: boolean,
  depth: number
) {
  const d01 = Math.hypot(v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2])
  const d12 = Math.hypot(v2[0] - v1[0], v2[1] - v1[1], v2[2] - v1[2])
  const d20 = Math.hypot(v0[0] - v2[0], v0[1] - v2[1], v0[2] - v2[2])
  const maxEdge = Math.max(d01, d12, d20)
  const minZ = Math.min(v0[2], v1[2], v2[2])
  const maxZ = Math.max(v0[2], v1[2], v2[2])
  const spansGround = minZ < 0.42 && maxZ > minZ + 0.08
  const limit = spansGround ? 0.14 : 0.72
  if (!useNativeUv && depth < 3 && maxEdge > limit) {
    const mid = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
      (a[0] + b[0]) * 0.5,
      (a[1] + b[1]) * 0.5,
      (a[2] + b[2]) * 0.5
    ]
    const midN = (a: [number, number, number], b: [number, number, number]): [number, number, number] => {
      const mx = a[0] + b[0],
        my = a[1] + b[1],
        mz = a[2] + b[2]
      const l = Math.hypot(mx, my, mz) || 1
      return [mx / l, my / l, mz / l]
    }
    const midU = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5]
    if (d01 >= d12 && d01 >= d20) {
      const vm = mid(v0, v1),
        nm = midN(n0, n1),
        um = midU(uv0, uv1)
      emitPropTri(acc, matIdx, kind, key, baseLin, v0, vm, v2, n0, nm, n2, uv0, um, uv2, useNativeUv, uvScale, horizWood, depth + 1)
      emitPropTri(acc, matIdx, kind, key, baseLin, vm, v1, v2, nm, n1, n2, um, uv1, uv2, useNativeUv, uvScale, horizWood, depth + 1)
      return
    }
    if (d12 >= d01 && d12 >= d20) {
      const vm = mid(v1, v2),
        nm = midN(n1, n2),
        um = midU(uv1, uv2)
      emitPropTri(acc, matIdx, kind, key, baseLin, v0, v1, vm, n0, n1, nm, uv0, uv1, um, useNativeUv, uvScale, horizWood, depth + 1)
      emitPropTri(acc, matIdx, kind, key, baseLin, v0, vm, v2, n0, nm, n2, uv0, um, uv2, useNativeUv, uvScale, horizWood, depth + 1)
      return
    }
    const vm = mid(v2, v0),
      nm = midN(n2, n0),
      um = midU(uv2, uv0)
    emitPropTri(acc, matIdx, kind, key, baseLin, v0, v1, vm, n0, n1, nm, uv0, uv1, um, useNativeUv, uvScale, horizWood, depth + 1)
    emitPropTri(acc, matIdx, kind, key, baseLin, vm, v1, v2, nm, n1, n2, um, uv1, uv2, useNativeUv, uvScale, horizWood, depth + 1)
    return
  }

  // Per-triangle consistent metric box-projected UV (keeps grain & texture density uniform in metres).
  const fnx = Math.abs(n0[0] + n1[0] + n2[0])
  const fny = Math.abs(n0[1] + n1[1] + n2[1])
  const fnz = Math.abs(n0[2] + n1[2] + n2[2])
  const projectUv = (v: [number, number, number]): [number, number] => {
    if (horizWood) {
      // Align v along X so wood grain runs lengthwise on horizontal bench slats & fence rails.
      if (fnz >= fnx && fnz >= fny) return [v[1] * uvScale, v[0] * uvScale]
      if (fny >= fnx) return [v[2] * uvScale, v[0] * uvScale]
      return [v[1] * uvScale, v[2] * uvScale]
    }
    if (fnz >= fnx && fnz >= fny) return [v[0] * uvScale, v[1] * uvScale]
    if (fnx >= fny) return [v[1] * uvScale, v[2] * uvScale]
    return [v[0] * uvScale, v[2] * uvScale]
  }

  const base = acc.pos.length / 3
  const verts: [
    [number, number, number],
    [number, number, number],
    [number, number]
  ][] = [
    [v0, n0, uv0],
    [v1, n1, uv1],
    [v2, n2, uv2]
  ]
  for (const [v, n, u] of verts) {
    acc.pos.push(v[0], v[1], v[2])
    acc.nor.push(n[0], n[1], n[2])
    const wc = weatherPropVertex(baseLin, kind, key, v[0], v[1], v[2], n[0], n[1], n[2])
    acc.col.push(wc[0], wc[1], wc[2])
    const uv = useNativeUv ? u : projectUv(v)
    acc.uv.push(uv[0], uv[1])
  }
  acc.idx.push(base, base + 1, base + 2)
  acc.tri.push(matIdx)
}

function props() {
  return PROPS.map(([name, kind, variant, seed, length]) => {
    const model = buildProp({ kind, seed, variant: variant || undefined, length })
    const acc = new Acc(propAxes)
    const tv = new Vector3()
    const tn = new Vector3()
    for (const part of model.parts) {
      const shape = shapeData(part.shape)
      const m = new Matrix4().compose(new Vector3(...part.p), new Quaternion(...part.q), new Vector3(...part.s))
      const nm = new Matrix3().getNormalMatrix(m)
      const baseLin: [number, number, number] = [lin(part.color[0]), lin(part.color[1]), lin(part.color[2])]
      const isBusGraphic =
        kind === 'bus-stop' && (part.p[0] > 1.7 || (Math.abs(part.p[0] - 1.52) < 0.12 && part.s[0] < 0.15 && part.p[1] > 0.3))
      let key: string
      if (part.glow && part.glow[0]) {
        key = GLOWS[part.glow[0]]
      } else if (kind === 'traffic-light' && part.shape === 'dome' && part.material === 'glass') {
        key = 'lens_off'
      } else if (part.material === 'paint') {
        if (CAST_PAINT_KINDS.has(kind)) key = 'cast_paint'
        else if (SIGN_KINDS.has(kind) || isBusGraphic) key = 'sign_paint'
        else key = 'prop_paint'
      } else {
        key = part.material
      }

      const matIdx = acc.mat(key)
      const useNativeUv = LENS_KEYS.has(key)
      const uvScale = key === 'wood' || key === 'concrete' || key === 'stone' ? 1.25 : 1.65
      const horizWood = key === 'wood' && part.s[0] > part.s[1] * 1.4

      const nVerts = shape.position.length / 3
      const bPos: [number, number, number][] = new Array(nVerts)
      const bNor: [number, number, number][] = new Array(nVerts)
      const bUv: [number, number][] = new Array(nVerts)
      for (let i = 0; i < nVerts; i++) {
        tv.set(shape.position[i * 3], shape.position[i * 3 + 1], shape.position[i * 3 + 2]).applyMatrix4(m)
        bPos[i] = propAxes(tv)
        tn.set(shape.normal[i * 3], shape.normal[i * 3 + 1], shape.normal[i * 3 + 2]).applyMatrix3(nm)
        if (tn.lengthSq() > 1e-12) tn.normalize()
        else tn.set(0, 1, 0)
        bNor[i] = propAxes(tn)
        bUv[i] = [shape.uv[i * 2], shape.uv[i * 2 + 1]]
      }

      const ix = shape.index
      for (let t = 0; t < ix.length; t += 3) {
        const i0 = ix[t],
          i1 = ix[t + 1],
          i2 = ix[t + 2]
        emitPropTri(
          acc,
          matIdx,
          kind,
          key,
          baseLin,
          bPos[i0],
          bPos[i1],
          bPos[i2],
          bNor[i0],
          bNor[i1],
          bNor[i2],
          bUv[i0],
          bUv[i1],
          bUv[i2],
          useNativeUv,
          uvScale,
          horizWood,
          0
        )
      }
    }
    return acc.done(name)
  })
}

// ---- write --------------------------------------------------------------------------------------------------------

const out = process.argv[2] ?? join(import.meta.dirname, 'assets')
mkdirSync(out, { recursive: true })
const { trees: treeList, leaves, barks } = buildTrees()
const data = { trees: treeList, leaves, barks, cars: cars(), tractors: tractors(), props: props() }
writeFileSync(join(out, 'ts_assets.json'), JSON.stringify(data))
for (const group of ['trees', 'cars', 'tractors', 'props'] as const)
  for (const m of data[group]) console.log(group, m.name, Buffer.from(m.index, 'base64').length / 12, 'tris', m.mats.join(','))
