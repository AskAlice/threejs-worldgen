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

function props() {
  return PROPS.map(([name, kind, variant, seed, length]) => {
    const model = buildProp({ kind, seed, variant: variant || undefined, length })
    const acc = new Acc(propAxes)
    for (const part of model.parts) {
      const shape = shapeData(part.shape)
      const m = new Matrix4().compose(new Vector3(...part.p), new Quaternion(...part.q), new Vector3(...part.s))
      const c: [number, number, number] = [lin(part.color[0]), lin(part.color[1]), lin(part.color[2])]
      const key =
        part.glow && part.glow[0]
          ? GLOWS[part.glow[0]]
          : part.material === 'paint'
            ? 'prop_paint'
            : part.material
      acc.add(shape.position, shape.index, m, () => c, () => key, shape.uv, shape.normal)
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
