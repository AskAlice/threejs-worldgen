/**
 * Three.js asset loading and procedural synthetic tile geometry library.
 *
 * Shared across tile-based WFC (ticket 42) and future grid-free graph grammars (ticket 44):
 * any {@link AssetCatalog} (including a {@link TilesetManifest} via `tilesetToCatalog`) loads into
 * one {@link AssetLibrary}, with per-material geometry merging so each `(asset, material)` renders
 * in a single `InstancedMesh` draw call.
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Matrix3,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Sphere,
  Vector3,
  type Material,
  type Object3D
} from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { AssetCatalog } from '../core/base.ts'
import { tilesetToCatalog, type TilesetManifest } from '../core/contract.ts'

/** One `(geometry, material)` renderable sub-part of a loaded primitive asset. */
export interface AssetMeshPart {
  /** Merged or standalone geometry in asset-local space. */
  readonly geometry: BufferGeometry
  /** Shared three.js material. */
  readonly material: Material
  /** Optional local transform relative to the asset root (identity when already baked). */
  readonly localMatrix: Matrix4
}

/** Loaded renderable representation of a single primitive asset (`id` matches `PrimitiveAsset.id`). */
export interface LoadedAsset {
  /** Asset identifier. */
  readonly id: string
  /** One entry per distinct material used by this asset. */
  readonly parts: readonly AssetMeshPart[]
  /** Geometries owned by this asset and disposed when the library is disposed. */
  readonly ownedGeometries: readonly BufferGeometry[]
  /** Materials owned by this asset and disposed when the library is disposed. */
  readonly ownedMaterials: readonly Material[]
}

/**
 * Disposable registry mapping asset IDs to renderable `(geometry, material)` parts.
 * Shared between tile-based WFC and graph-grammar instanced renderers.
 */
export class AssetLibrary {
  private readonly assets = new Map<string, LoadedAsset>()
  private readonly sharedMaterials = new Set<Material>()
  private isDisposed = false

  /** Create an asset library optionally pre-populated with assets and shared owned materials. */
  constructor(initialAssets?: readonly LoadedAsset[], sharedOwnedMaterials?: readonly Material[]) {
    if (initialAssets) {
      for (const asset of initialAssets) this.assets.set(asset.id, asset)
    }
    if (sharedOwnedMaterials) {
      for (const mat of sharedOwnedMaterials) this.sharedMaterials.add(mat)
    }
  }

  /** Whether {@link dispose} has been called on this library. */
  get disposed(): boolean {
    return this.isDisposed
  }

  /** Number of registered assets in this library. */
  get size(): number {
    return this.assets.size
  }

  /** Retrieve a loaded asset by ID, or `undefined` if absent. */
  get(id: string): LoadedAsset | undefined {
    return this.assets.get(id)
  }

  /** Return `true` when `id` is registered in this library. */
  has(id: string): boolean {
    return this.assets.has(id)
  }

  /** Register or replace a {@link LoadedAsset}. */
  set(asset: LoadedAsset): this {
    this.assets.set(asset.id, asset)
    return this
  }

  /** Return all registered asset IDs. */
  ids(): string[] {
    return [...this.assets.keys()]
  }

  /** Dispose every owned geometry and material across all assets (idempotent). */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    const disposedGeo = new Set<BufferGeometry>()
    const disposedMat = new Set<Material>()
    for (const asset of this.assets.values()) {
      for (const g of asset.ownedGeometries) {
        if (!disposedGeo.has(g)) {
          disposedGeo.add(g)
          g.dispose()
        }
      }
      for (const m of asset.ownedMaterials) {
        if (!disposedMat.has(m)) {
          disposedMat.add(m)
          m.dispose()
        }
      }
    }
    for (const m of this.sharedMaterials) {
      if (!disposedMat.has(m)) {
        disposedMat.add(m)
        m.dispose()
      }
    }
    this.assets.clear()
    this.sharedMaterials.clear()
  }
}

/** Minimal loader contract accepted by {@link loadAssetLibrary} (satisfied by three.js `GLTFLoader`). */
export interface GLTFLoaderLike {
  /** Load a glTF / GLB resource from `url` and resolve with an object containing a `scene` `Object3D`. */
  loadAsync(url: string): Promise<{
    /** Root `Object3D` scene extracted from the glTF / GLB asset. */
    readonly scene: Object3D
  }>
}

/** Options for {@link loadAssetLibrary}. */
export interface LoadAssetLibraryOptions {
  /** Base URL used to resolve relative `asset.mesh` paths (e.g. directory containing `tileset.json`). */
  readonly baseUrl?: string
  /** Optional custom GLTF loader instance (defaults to a new `GLTFLoader`). */
  readonly loader?: GLTFLoaderLike
  /** Whether to merge sub-meshes sharing a material into one geometry per `(asset, material)` (default `true`). */
  readonly mergeByMaterial?: boolean
}

/** Fetch and parse a `tileset.json` manifest from `url`. */
export async function loadTilesetManifest(
  url: string,
  options?: { readonly fetch?: typeof fetch }
): Promise<TilesetManifest> {
  const fetchFn = options?.fetch ?? globalThis.fetch
  const res = await fetchFn(url)
  if (!res.ok) {
    throw new Error(`Failed to fetch tileset manifest from "${url}": HTTP ${res.status}`)
  }
  return (await res.json()) as TilesetManifest
}

function resolveAssetUrl(meshPath: string, baseUrl?: string): string {
  if (/^(?:https?:|data:|blob:|\/)/.test(meshPath) || !baseUrl) return meshPath
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return `${normalizedBase}${meshPath}`
}

/**
 * Merge a list of transformed geometries into one non-indexed `BufferGeometry` with `position`, `normal`, and `uv`
 * attributes and explicit bounding box/sphere. Returns `null` if any input lacks `position`.
 */
export function mergeBakedGeometries(
  entries: readonly { readonly geometry: BufferGeometry; readonly matrix: Matrix4 }[]
): BufferGeometry | null {
  if (entries.length === 0) return null

  let totalVerts = 0
  let anyUv = false
  for (const { geometry } of entries) {
    const pos = geometry.getAttribute('position')
    if (!pos) return null
    const index = geometry.getIndex()
    totalVerts += index ? index.count : pos.count
    if (geometry.getAttribute('uv')) anyUv = true
  }
  if (totalVerts === 0) return null

  const positions = new Float32Array(totalVerts * 3)
  const normals = new Float32Array(totalVerts * 3)
  const uvs = anyUv ? new Float32Array(totalVerts * 2) : null

  const v = new Vector3()
  const n = new Vector3()
  const normalMat = new Matrix3()
  let cursor = 0

  for (const { geometry, matrix } of entries) {
    const posAttr = geometry.getAttribute('position')
    const normAttr = geometry.getAttribute('normal')
    const uvAttr = geometry.getAttribute('uv')
    const index = geometry.getIndex()
    const count = index ? index.count : posAttr.count
    normalMat.getNormalMatrix(matrix)

    for (let i = 0; i < count; i++) {
      const vi = index ? index.getX(i) : i
      v.set(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi)).applyMatrix4(matrix)
      const o3 = cursor * 3
      positions[o3] = v.x
      positions[o3 + 1] = v.y
      positions[o3 + 2] = v.z

      if (normAttr) {
        n.set(normAttr.getX(vi), normAttr.getY(vi), normAttr.getZ(vi)).applyMatrix3(normalMat).normalize()
        normals[o3] = n.x
        normals[o3 + 1] = n.y
        normals[o3 + 2] = n.z
      } else {
        normals[o3] = 0
        normals[o3 + 1] = 1
        normals[o3 + 2] = 0
      }

      if (uvs) {
        const o2 = cursor * 2
        if (uvAttr) {
          uvs[o2] = uvAttr.getX(vi)
          uvs[o2 + 1] = uvAttr.getY(vi)
        } else {
          uvs[o2] = 0
          uvs[o2 + 1] = 0
        }
      }
      cursor++
    }
  }

  const merged = new BufferGeometry()
  merged.setAttribute('position', new BufferAttribute(positions, 3))
  merged.setAttribute('normal', new BufferAttribute(normals, 3))
  if (uvs) merged.setAttribute('uv', new BufferAttribute(uvs, 2))
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}

/**
 * Extract renderable `(geometry, material)` parts from a loaded glTF scene or `Object3D`.
 * When `mergeByMaterial` is `true` (default), sub-meshes sharing a material are merged with their
 * local transforms baked in so each `(tile, material)` becomes a single `InstancedMesh`.
 */
export function extractMeshParts(
  root: Object3D,
  mergeByMaterial = true
): {
  /** Renderable `(geometry, material, localMatrix)` parts extracted from `root`. */
  readonly parts: AssetMeshPart[]
  /** Geometries owned by this extraction and safe to dispose when released. */
  readonly ownedGeometries: BufferGeometry[]
  /** Materials referenced by this extraction. */
  readonly ownedMaterials: Material[]
} {
  root.updateMatrixWorld(true)
  const invRoot = new Matrix4().copy(root.matrixWorld).invert()
  const byMaterial = new Map<Material, { geometry: BufferGeometry; matrix: Matrix4 }[]>()
  const sourceGeometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()

  root.traverse((obj) => {
    const mesh = obj as Mesh
    if (!mesh.isMesh || !mesh.geometry || !mesh.material) return
    const relMatrix = new Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld)
    const geo = mesh.geometry
    sourceGeometries.add(geo)

    if (Array.isArray(mesh.material)) {
      const groups = geo.groups.length > 0 ? geo.groups : [{ start: 0, count: Infinity, materialIndex: 0 }]
      for (const group of groups) {
        const mat = mesh.material[group.materialIndex ?? 0]
        if (!mat) continue
        materials.add(mat)
        const slice = sliceGeometryGroup(geo, group.start, group.count)
        let bucket = byMaterial.get(mat)
        if (!bucket) {
          bucket = []
          byMaterial.set(mat, bucket)
        }
        bucket.push({ geometry: slice, matrix: relMatrix })
      }
    } else {
      const mat = mesh.material
      materials.add(mat)
      let bucket = byMaterial.get(mat)
      if (!bucket) {
        bucket = []
        byMaterial.set(mat, bucket)
      }
      bucket.push({ geometry: geo, matrix: relMatrix })
    }
  })

  const parts: AssetMeshPart[] = []
  const ownedGeometries: BufferGeometry[] = []
  const identity = new Matrix4()

  for (const [material, entries] of byMaterial) {
    if (mergeByMaterial) {
      const merged = mergeBakedGeometries(entries)
      if (merged) {
        ownedGeometries.push(merged)
        parts.push({ geometry: merged, material, localMatrix: identity.clone() })
        continue
      }
    }
    for (const entry of entries) {
      const cloned = entry.geometry.clone()
      if (!cloned.boundingSphere) cloned.computeBoundingSphere()
      if (!cloned.boundingBox) cloned.computeBoundingBox()
      ownedGeometries.push(cloned)
      parts.push({ geometry: cloned, material, localMatrix: entry.matrix.clone() })
    }
  }

  // Dispose temporary sliced geometries and original unreferenced loader geometries.
  for (const entries of byMaterial.values()) {
    for (const entry of entries) {
      if (!sourceGeometries.has(entry.geometry)) entry.geometry.dispose()
    }
  }
  for (const g of sourceGeometries) {
    if (!ownedGeometries.includes(g)) g.dispose()
  }

  return {
    parts,
    ownedGeometries,
    ownedMaterials: [...materials]
  }
}

function sliceGeometryGroup(geo: BufferGeometry, start: number, count: number): BufferGeometry {
  const index = geo.getIndex()
  const pos = geo.getAttribute('position')
  const total = index ? index.count : pos.count
  const end = Math.min(total, start + count)
  const sliceLen = Math.max(0, end - start)
  const out = new BufferGeometry()
  const positions = new Float32Array(sliceLen * 3)
  const norm = geo.getAttribute('normal')
  const normals = norm ? new Float32Array(sliceLen * 3) : null
  const uv = geo.getAttribute('uv')
  const uvs = uv ? new Float32Array(sliceLen * 2) : null

  for (let i = 0; i < sliceLen; i++) {
    const vi = index ? index.getX(start + i) : start + i
    const o3 = i * 3
    positions[o3] = pos.getX(vi)
    positions[o3 + 1] = pos.getY(vi)
    positions[o3 + 2] = pos.getZ(vi)
    if (normals && norm) {
      normals[o3] = norm.getX(vi)
      normals[o3 + 1] = norm.getY(vi)
      normals[o3 + 2] = norm.getZ(vi)
    }
    if (uvs && uv) {
      const o2 = i * 2
      uvs[o2] = uv.getX(vi)
      uvs[o2 + 1] = uv.getY(vi)
    }
  }
  out.setAttribute('position', new BufferAttribute(positions, 3))
  if (normals) out.setAttribute('normal', new BufferAttribute(normals, 3))
  if (uvs) out.setAttribute('uv', new BufferAttribute(uvs, 2))
  return out
}

/**
 * Load all non-null GLB/glTF assets from an {@link AssetCatalog} (or a {@link TilesetManifest} via
 * {@link tilesetToCatalog}) into an {@link AssetLibrary}.
 */
export async function loadAssetLibrary(
  catalogOrManifest: AssetCatalog | TilesetManifest,
  options: LoadAssetLibraryOptions = {}
): Promise<AssetLibrary> {
  const catalog: AssetCatalog = 'assets' in catalogOrManifest ? catalogOrManifest : tilesetToCatalog(catalogOrManifest)
  const loader: GLTFLoaderLike = options.loader ?? new GLTFLoader()
  const mergeByMaterial = options.mergeByMaterial ?? true

  // Cache loaded scenes by resolved URL so tiles sharing a GLB do not fetch twice.
  const urlCache = new Map<string, Promise<ReturnType<typeof extractMeshParts>>>()
  const loadedAssets: LoadedAsset[] = []

  const loadUrl = (url: string) => {
    let promise = urlCache.get(url)
    if (!promise) {
      promise = loader.loadAsync(url).then((gltf) => extractMeshParts(gltf.scene, mergeByMaterial))
      urlCache.set(url, promise)
    }
    return promise
  }

  await Promise.all(
    catalog.assets.map(async (asset) => {
      if (asset.mesh === null) return
      const url = resolveAssetUrl(asset.mesh, options.baseUrl)
      const extracted = await loadUrl(url)
      loadedAssets.push({
        id: asset.id,
        parts: extracted.parts,
        ownedGeometries: extracted.ownedGeometries,
        ownedMaterials: extracted.ownedMaterials
      })
    })
  )

  return new AssetLibrary(loadedAssets)
}

// ---------- Procedural synthetic building geometry (BufferGeometry built straight into typed arrays) ----------

interface BoxDef {
  readonly minX: number
  readonly maxX: number
  readonly minY: number
  readonly maxY: number
  readonly minZ: number
  readonly maxZ: number
}

function buildBoxesGeometry(boxes: readonly BoxDef[]): BufferGeometry {
  const vertsPerBox = 36
  const totalVerts = boxes.length * vertsPerBox
  const positions = new Float32Array(totalVerts * 3)
  const normals = new Float32Array(totalVerts * 3)
  const uvs = new Float32Array(totalVerts * 2)
  let vi = 0

  const pushQuad = (
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    p3: readonly [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    uScale: number,
    vScale: number
  ): void => {
    const tri: readonly (readonly [readonly [number, number, number], number, number])[] = [
      [p0, 0, 0],
      [p1, uScale, 0],
      [p2, uScale, vScale],
      [p0, 0, 0],
      [p2, uScale, vScale],
      [p3, 0, vScale]
    ]
    for (let i = 0; i < 6; i++) {
      const [p, u, v] = tri[i]
      const o3 = vi * 3
      positions[o3] = p[0]
      positions[o3 + 1] = p[1]
      positions[o3 + 2] = p[2]
      normals[o3] = nx
      normals[o3 + 1] = ny
      normals[o3 + 2] = nz
      const o2 = vi * 2
      uvs[o2] = u
      uvs[o2 + 1] = v
      vi++
    }
  }

  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY

  for (const b of boxes) {
    const { minX: x0, maxX: x1, minY: y0, maxY: y1, minZ: z0, maxZ: z1 } = b
    if (x0 < minX) minX = x0
    if (y0 < minY) minY = y0
    if (z0 < minZ) minZ = z0
    if (x1 > maxX) maxX = x1
    if (y1 > maxY) maxY = y1
    if (z1 > maxZ) maxZ = z1
    const dx = x1 - x0
    const dy = y1 - y0
    const dz = z1 - z0
    // +Z
    pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, dx, dy)
    // -Z
    pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1, dx, dy)
    // +X
    pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0, dz, dy)
    // -X
    pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0, dz, dy)
    // +Y
    pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0, dx, dz)
    // -Y
    pushQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0, dx, dz)
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('normal', new BufferAttribute(normals, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  const box = new Box3(new Vector3(minX, minY, minZ), new Vector3(maxX, maxY, maxZ))
  geo.boundingBox = box
  const sphere = new Sphere()
  box.getBoundingSphere(sphere)
  geo.boundingSphere = sphere
  return geo
}

/**
 * Create a procedural three.js {@link AssetLibrary} matching {@link createSyntheticBuildingTileset}.
 * Every tile obeys the contract bounds `x ∈ [-sx/2, sx/2], y ∈ [0, sy], z ∈ [-sz/2, sz/2]` and
 * merges boxes per material so each `(tile, material)` renders in one `InstancedMesh`.
 */
export function createSyntheticBuildingAssetLibrary(manifest: TilesetManifest): AssetLibrary {
  const [sx, sy, sz] = manifest.cellSize
  const hx = sx / 2
  const hz = sz / 2

  const matBrick = new MeshStandardNodeMaterial({ color: '#9c5240', roughness: 0.88, metalness: 0.02 })
  const matStucco = new MeshStandardNodeMaterial({ color: '#dcd2c0', roughness: 0.82, metalness: 0.02 })
  const matTrim = new MeshStandardNodeMaterial({ color: '#6b655e', roughness: 0.72, metalness: 0.05 })
  const matGlass = new MeshStandardNodeMaterial({ color: '#2b4459', roughness: 0.14, metalness: 0.45 })
  const matWood = new MeshStandardNodeMaterial({ color: '#5c3c28', roughness: 0.78, metalness: 0.02 })
  const matRoof = new MeshStandardNodeMaterial({ color: '#45484d', roughness: 0.9, metalness: 0.04 })
  const matInterior = new MeshStandardNodeMaterial({ color: '#78726a', roughness: 0.92, metalness: 0.0 })
  const allMaterials = [matBrick, matStucco, matTrim, matGlass, matWood, matRoof, matInterior]

  const identity = new Matrix4()

  const makeAsset = (
    id: string,
    groups: readonly { readonly material: Material; readonly boxes: readonly BoxDef[] }[]
  ): LoadedAsset => {
    const parts: AssetMeshPart[] = []
    const ownedGeometries: BufferGeometry[] = []
    for (const g of groups) {
      if (g.boxes.length === 0) continue
      const geometry = buildBoxesGeometry(g.boxes)
      ownedGeometries.push(geometry)
      parts.push({ geometry, material: g.material, localMatrix: identity.clone() })
    }
    return { id, parts, ownedGeometries, ownedMaterials: [] }
  }

  const assets: LoadedAsset[] = []
  const wallDepth = hz - 0.12 // slight facade setback for crisp architectural depth

  for (const tile of manifest.tiles) {
    if (tile.mesh === null) continue
    switch (tile.id) {
      case 'interior_fill':
        assets.push(
          makeAsset(tile.id, [
            { material: matInterior, boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: sy, minZ: -hz, maxZ: hz }] }
          ])
        )
        break

      case 'ground_wall_plain':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matBrick,
              boxes: [{ minX: -hx, maxX: hx, minY: 0.28, maxY: sy - 0.18, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: hx, minY: 0, maxY: 0.28, minZ: -hz, maxZ: wallDepth + 0.06 },
                { minX: -hx, maxX: hx, minY: sy - 0.18, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.08 }
              ]
            }
          ])
        )
        break

      case 'ground_wall_door':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matBrick,
              boxes: [{ minX: -hx, maxX: hx, minY: 0.28, maxY: sy - 0.18, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: hx, minY: 0, maxY: 0.28, minZ: -hz, maxZ: wallDepth + 0.06 },
                { minX: -hx, maxX: hx, minY: sy - 0.18, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.08 },
                { minX: -0.68, maxX: 0.68, minY: 2.28, maxY: 2.46, minZ: wallDepth, maxZ: wallDepth + 0.12 }
              ]
            },
            {
              material: matWood,
              boxes: [
                { minX: -0.55, maxX: 0.55, minY: 0.08, maxY: 2.28, minZ: wallDepth - 0.02, maxZ: wallDepth + 0.06 }
              ]
            }
          ])
        )
        break

      case 'ground_wall_storefront':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matBrick,
              boxes: [{ minX: -hx, maxX: hx, minY: 0.28, maxY: sy - 0.18, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: hx, minY: 0, maxY: 0.28, minZ: -hz, maxZ: wallDepth + 0.06 },
                { minX: -hx, maxX: hx, minY: sy - 0.18, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.08 },
                { minX: -1.25, maxX: 1.25, minY: 2.38, maxY: 2.6, minZ: wallDepth, maxZ: wallDepth + 0.16 }
              ]
            },
            {
              material: matGlass,
              boxes: [
                { minX: -1.12, maxX: 1.12, minY: 0.42, maxY: 2.35, minZ: wallDepth - 0.02, maxZ: wallDepth + 0.05 }
              ]
            }
          ])
        )
        break

      case 'ground_corner_outer':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matBrick,
              boxes: [{ minX: -hx, maxX: wallDepth, minY: 0.28, maxY: sy - 0.18, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: wallDepth + 0.06, minY: 0, maxY: 0.28, minZ: -hz, maxZ: wallDepth + 0.06 },
                { minX: -hx, maxX: wallDepth + 0.08, minY: sy - 0.18, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.08 },
                {
                  minX: wallDepth - 0.22,
                  maxX: wallDepth + 0.04,
                  minY: 0.28,
                  maxY: sy - 0.18,
                  minZ: wallDepth - 0.22,
                  maxZ: wallDepth + 0.04
                }
              ]
            }
          ])
        )
        break

      case 'ground_corner_inner':
        assets.push(
          makeAsset(tile.id, [
            { material: matBrick, boxes: [{ minX: -hx, maxX: hx, minY: 0.28, maxY: sy - 0.18, minZ: -hz, maxZ: hz }] },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: hx, minY: 0, maxY: 0.28, minZ: -hz, maxZ: hz },
                { minX: -hx, maxX: hx, minY: sy - 0.18, maxY: sy, minZ: -hz, maxZ: hz }
              ]
            }
          ])
        )
        break

      case 'upper_wall_window':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matStucco,
              boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: sy - 0.12, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: hx, minY: sy - 0.12, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.06 },
                { minX: -0.95, maxX: -0.18, minY: 0.85, maxY: 0.96, minZ: wallDepth, maxZ: wallDepth + 0.1 },
                { minX: 0.18, maxX: 0.95, minY: 0.85, maxY: 0.96, minZ: wallDepth, maxZ: wallDepth + 0.1 }
              ]
            },
            {
              material: matGlass,
              boxes: [
                { minX: -0.88, maxX: -0.25, minY: 0.96, maxY: 2.35, minZ: wallDepth - 0.02, maxZ: wallDepth + 0.05 },
                { minX: 0.25, maxX: 0.88, minY: 0.96, maxY: 2.35, minZ: wallDepth - 0.02, maxZ: wallDepth + 0.05 }
              ]
            }
          ])
        )
        break

      case 'upper_wall_balcony':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matStucco,
              boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: sy - 0.12, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: hx, minY: sy - 0.12, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.06 },
                { minX: -1.15, maxX: 1.15, minY: 0.05, maxY: 0.22, minZ: wallDepth, maxZ: hz },
                { minX: -1.15, maxX: 1.15, minY: 0.95, maxY: 1.05, minZ: hz - 0.08, maxZ: hz },
                { minX: -1.15, maxX: -1.07, minY: 0.22, maxY: 1.05, minZ: wallDepth, maxZ: hz },
                { minX: 1.07, maxX: 1.15, minY: 0.22, maxY: 1.05, minZ: wallDepth, maxZ: hz }
              ]
            },
            {
              material: matGlass,
              boxes: [
                { minX: -0.75, maxX: 0.75, minY: 0.22, maxY: 2.4, minZ: wallDepth - 0.02, maxZ: wallDepth + 0.05 }
              ]
            }
          ])
        )
        break

      case 'upper_wall_bay':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matStucco,
              boxes: [
                { minX: -hx, maxX: hx, minY: 0, maxY: sy - 0.12, minZ: -hz, maxZ: wallDepth },
                { minX: -1.05, maxX: 1.05, minY: 0.35, maxY: sy - 0.22, minZ: wallDepth, maxZ: hz }
              ]
            },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: hx, minY: sy - 0.12, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.06 },
                { minX: -1.1, maxX: 1.1, minY: sy - 0.24, maxY: sy - 0.12, minZ: wallDepth, maxZ: hz },
                { minX: -1.1, maxX: 1.1, minY: 0.25, maxY: 0.38, minZ: wallDepth, maxZ: hz }
              ]
            },
            {
              material: matGlass,
              boxes: [{ minX: -0.82, maxX: 0.82, minY: 0.92, maxY: 2.38, minZ: hz - 0.05, maxZ: hz + 0.01 }]
            }
          ])
        )
        break

      case 'upper_wall_plain':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matStucco,
              boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: sy - 0.12, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [{ minX: -hx, maxX: hx, minY: sy - 0.12, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.06 }]
            }
          ])
        )
        break

      case 'upper_corner_outer':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matStucco,
              boxes: [{ minX: -hx, maxX: wallDepth, minY: 0, maxY: sy - 0.12, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: wallDepth + 0.06, minY: sy - 0.12, maxY: sy, minZ: -hz, maxZ: wallDepth + 0.06 },
                {
                  minX: wallDepth - 0.2,
                  maxX: wallDepth + 0.04,
                  minY: 0,
                  maxY: sy - 0.12,
                  minZ: wallDepth - 0.2,
                  maxZ: wallDepth + 0.04
                }
              ]
            }
          ])
        )
        break

      case 'upper_corner_inner':
        assets.push(
          makeAsset(tile.id, [
            { material: matStucco, boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: sy - 0.12, minZ: -hz, maxZ: hz }] },
            { material: matTrim, boxes: [{ minX: -hx, maxX: hx, minY: sy - 0.12, maxY: sy, minZ: -hz, maxZ: hz }] }
          ])
        )
        break

      case 'roof_flat_interior':
        assets.push(
          makeAsset(tile.id, [
            { material: matRoof, boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: 0.35, minZ: -hz, maxZ: hz }] }
          ])
        )
        break

      case 'roof_parapet_edge':
        assets.push(
          makeAsset(tile.id, [
            { material: matRoof, boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: 0.35, minZ: -hz, maxZ: wallDepth }] },
            {
              material: matTrim,
              boxes: [
                { minX: -hx, maxX: hx, minY: 0, maxY: 0.92, minZ: wallDepth - 0.28, maxZ: wallDepth + 0.06 },
                { minX: -hx, maxX: hx, minY: 0.92, maxY: 1.04, minZ: wallDepth - 0.32, maxZ: wallDepth + 0.1 }
              ]
            }
          ])
        )
        break

      case 'roof_parapet_corner_outer':
        assets.push(
          makeAsset(tile.id, [
            {
              material: matRoof,
              boxes: [{ minX: -hx, maxX: wallDepth, minY: 0, maxY: 0.35, minZ: -hz, maxZ: wallDepth }]
            },
            {
              material: matTrim,
              boxes: [
                {
                  minX: -hx,
                  maxX: wallDepth + 0.06,
                  minY: 0,
                  maxY: 0.92,
                  minZ: wallDepth - 0.28,
                  maxZ: wallDepth + 0.06
                },
                {
                  minX: wallDepth - 0.28,
                  maxX: wallDepth + 0.06,
                  minY: 0,
                  maxY: 0.92,
                  minZ: -hz,
                  maxZ: wallDepth + 0.06
                },
                {
                  minX: -hx,
                  maxX: wallDepth + 0.1,
                  minY: 0.92,
                  maxY: 1.04,
                  minZ: wallDepth - 0.32,
                  maxZ: wallDepth + 0.1
                },
                {
                  minX: wallDepth - 0.32,
                  maxX: wallDepth + 0.1,
                  minY: 0.92,
                  maxY: 1.04,
                  minZ: -hz,
                  maxZ: wallDepth + 0.1
                }
              ]
            }
          ])
        )
        break

      case 'roof_parapet_corner_inner':
        assets.push(
          makeAsset(tile.id, [
            { material: matRoof, boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: 0.35, minZ: -hz, maxZ: hz }] },
            {
              material: matTrim,
              boxes: [{ minX: wallDepth - 0.28, maxX: hx, minY: 0, maxY: 1.04, minZ: wallDepth - 0.28, maxZ: hz }]
            }
          ])
        )
        break

      default:
        assets.push(
          makeAsset(tile.id, [
            { material: matStucco, boxes: [{ minX: -hx, maxX: hx, minY: 0, maxY: sy, minZ: -hz, maxZ: hz }] }
          ])
        )
        break
    }
  }

  return new AssetLibrary(assets, allMaterials)
}
