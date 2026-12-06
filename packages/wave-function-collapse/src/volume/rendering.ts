/**
 * Three.js instanced rendering layer for the dual-grid volume pipeline:
 * - Per-instance `aTint` (vec3), `aWear` (float), and `aEmission` (float) via `InstancedBufferAttribute`
 *   read by TSL nodes on `MeshStandardNodeMaterial` (or `onBeforeCompile` on classic `MeshStandardMaterial`),
 *   so buildings vary cleanly with zero per-building material variants.
 * - Mirrored-winding-safe `VolumeInstancedView` (bakes negative-scale X-mirror + reversed triangle winding
 *   into cached mirrored geometries sharing the exact same material, avoiding inside-out normals/shadows).
 * - Chunked (`16×8×16`) live updates and imperative `VolumeBuildingModel` controller.
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Sphere,
  Vector3,
  type Material
} from 'three/webgpu'
import { attribute, clamp, float, mx_noise_float, positionWorld, texture, vec3 } from 'three/tsl'
import type { SynthesisPlacement, Vec3 } from '../core/base.ts'
import type { AssetLibrary } from '../three/assets.ts'
import { DEFAULT_INSTANCED_VIEW_OPTIONS, type InstancedSynthesisOptions } from '../three/instancing.ts'
import { buildGreedyColliders, type VolumeColliderBox } from './colliders.ts'
import type { ConfigSetManifest } from './configset.ts'
import {
  DEFAULT_CHUNK_SIZE,
  VolumeDetailSession,
  buildVolumeChunks,
  detailSolutionToPlacements,
  type DetailSolution,
  type DetailSolveOptions,
  type VolumeChunk
} from './detail-wfc.ts'
import {
  createSyntheticConfigSetAssetLibrary,
  loadConfigSetAssetLibrary,
  loadConfigSetManifest
} from './synthetic-meshes.ts'
import type { VolumeBounds, VolumeGrid } from './volume-grid.ts'
import type { VolumeSolverClient } from './worker-protocol.ts'

/** Attribute names bound onto every instanced geometry rendered by {@link VolumeInstancedView}. */
export const VOLUME_INSTANCE_ATTRIBUTES = {
  tint: 'aTint',
  wear: 'aWear',
  emission: 'aEmission'
} as const

/** Options for {@link applyInstanceAttributesToMaterial}. */
export interface InstanceAttributeMaterialOptions {
  /** Whether this material responds to `aEmission` (e.g. glazing / lit windows, default `false`). */
  readonly enableEmission?: boolean
  /** Emissive tint RGB `[r, g, b]` scaled by `aEmission` (default warm tungsten `[1.0, 0.85, 0.6]`). */
  readonly emissiveColor?: Vec3
  /** Emissive intensity multiplier (default `1.2`). */
  readonly emissiveStrength?: number
  /** Maximum roughness increase added by `aWear` (default `0.15`). */
  readonly wearRoughnessBoost?: number
}

// biome-ignore lint/suspicious/noExplicitAny: TSL node graphs are dynamically typed in three/tsl
type TslNode = any

const INSTANCE_ATTR_TAG = '__wfcVolumeInstanceAttrsApplied'

/**
 * Wire per-instance `aTint` (vec3), `aWear` (float), and `aEmission` (float) attributes into a shared
 * material without cloning or branching materials per building.
 *
 * Supports both `MeshStandardNodeMaterial` (TSL nodes for WebGPU/WebGL node backend) and classic
 * `MeshStandardMaterial` (`onBeforeCompile` shader injection). Idempotent.
 */
export function applyInstanceAttributesToMaterial<T extends Material>(
  material: T,
  options: InstanceAttributeMaterialOptions = {}
): T {
  const ud = material.userData as Record<string, unknown>
  if (ud[INSTANCE_ATTR_TAG]) return material
  ud[INSTANCE_ATTR_TAG] = true

  const enableEmission = options.enableEmission ?? false
  const emissiveColor = options.emissiveColor ?? [1.0, 0.85, 0.6]
  const emissiveStrength = options.emissiveStrength ?? 1.2
  const wearRoughnessBoost = options.wearRoughnessBoost ?? 0.15

  if (material instanceof MeshStandardNodeMaterial) {
    const aTint = attribute(VOLUME_INSTANCE_ATTRIBUTES.tint, 'vec3') as TslNode
    const aWear = attribute(VOLUME_INSTANCE_ATTRIBUTES.wear, 'float') as TslNode
    const aEmission = attribute(VOLUME_INSTANCE_ATTRIBUTES.emission, 'float') as TslNode

    // Smooth low-frequency world-space architectural weathering driven by per-instance wear (no sparkle/camo noise).
    const macroNoise = mx_noise_float((positionWorld as TslNode).mul(0.55))
      .mul(0.5)
      .add(0.5) as TslNode
    const wearDarken = float(1).sub(aWear.mul(macroNoise.mul(0.14).add(0.06))) as TslNode

    const baseColor = vec3(material.color.r, material.color.g, material.color.b) as TslNode
    const prevColorNode = material.colorNode as TslNode | null
    const mapColor = material.map ? (texture(material.map).rgb as TslNode).mul(baseColor) : baseColor
    material.colorNode = (prevColorNode ? prevColorNode : mapColor).mul(aTint).mul(wearDarken)

    const baseRough = float(typeof material.roughness === 'number' ? material.roughness : 0.85) as TslNode
    const prevRoughNode = material.roughnessNode as TslNode | null
    material.roughnessNode = clamp(
      (prevRoughNode ? prevRoughNode : baseRough).add(aWear.mul(wearRoughnessBoost)),
      0.06,
      0.98
    )

    if (enableEmission) {
      const glow = vec3(emissiveColor[0], emissiveColor[1], emissiveColor[2]).mul(aEmission.mul(emissiveStrength))
      const prevEmissive = material.emissiveNode as TslNode | null
      material.emissiveNode = prevEmissive ? prevEmissive.add(glow) : glow
    }
    material.needsUpdate = true
    return material
  }

  // Fallback for classic non-node three.js Shader/Standard materials via onBeforeCompile.
  const prevCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aTint;
attribute float aWear;
attribute float aEmission;
varying vec3 vInstanceTint;
varying float vInstanceWear;
varying float vInstanceEmission;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vInstanceTint = aTint;
vInstanceWear = aWear;
vInstanceEmission = aEmission;`
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vInstanceTint;
varying float vInstanceWear;
varying float vInstanceEmission;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb *= vInstanceTint * (1.0 - vInstanceWear * 0.14);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + vInstanceWear * ${wearRoughnessBoost.toFixed(3)}, 0.06, 0.98);`
      )
    if (enableEmission) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += vec3(${emissiveColor[0].toFixed(3)}, ${emissiveColor[1].toFixed(3)}, ${emissiveColor[2].toFixed(3)}) * (vInstanceEmission * ${emissiveStrength.toFixed(3)});`
      )
    }
  }
  material.needsUpdate = true
  return material
}

/**
 * Create a lightweight wrapper `BufferGeometry` that shares all vertex attributes with `source`
 * so per-`InstancedMesh` `InstancedBufferAttribute`s can be attached without mutating the library geometry.
 */
function createInstancedGeometryShell(source: BufferGeometry): BufferGeometry {
  const shell = new BufferGeometry()
  const index = source.getIndex()
  if (index) shell.setIndex(index)
  for (const name of Object.keys(source.attributes)) {
    shell.setAttribute(name, source.attributes[name])
  }
  shell.groups = source.groups.map((g) => ({ ...g }))
  if (!source.boundingBox) source.computeBoundingBox()
  if (!source.boundingSphere) source.computeBoundingSphere()
  shell.boundingBox = source.boundingBox ? source.boundingBox.clone() : null
  shell.boundingSphere = source.boundingSphere ? source.boundingSphere.clone() : null
  return shell
}

/**
 * Create an X-mirrored copy of `source` with negated `position.x`, negated `normal.x`, and swapped
 * triangle winding `(v1 <-> v2)` so mirrored instances render with positive determinant (`scale = [1, 1, 1]`),
 * outward normals, and accurate `FrontSide` culling/shadows using the exact same shared material.
 */
function buildMirroredGeometry(source: BufferGeometry): BufferGeometry {
  const posAttr = source.getAttribute('position')
  const normAttr = source.getAttribute('normal')
  const uvAttr = source.getAttribute('uv')
  const index = source.getIndex()
  const out = new BufferGeometry()

  if (index) {
    const posArr = new Float32Array(posAttr.count * 3)
    for (let i = 0; i < posAttr.count; i++) {
      posArr[i * 3] = -posAttr.getX(i)
      posArr[i * 3 + 1] = posAttr.getY(i)
      posArr[i * 3 + 2] = posAttr.getZ(i)
    }
    out.setAttribute('position', new BufferAttribute(posArr, 3))
    if (normAttr) {
      const normArr = new Float32Array(normAttr.count * 3)
      for (let i = 0; i < normAttr.count; i++) {
        normArr[i * 3] = -normAttr.getX(i)
        normArr[i * 3 + 1] = normAttr.getY(i)
        normArr[i * 3 + 2] = normAttr.getZ(i)
      }
      out.setAttribute('normal', new BufferAttribute(normArr, 3))
    }
    if (uvAttr) out.setAttribute('uv', uvAttr)

    const idxCount = index.count
    const nextIdx = posAttr.count > 65535 ? new Uint32Array(idxCount) : new Uint16Array(idxCount)
    for (let i = 0; i + 2 < idxCount; i += 3) {
      nextIdx[i] = index.getX(i)
      nextIdx[i + 1] = index.getX(i + 2)
      nextIdx[i + 2] = index.getX(i + 1)
    }
    out.setIndex(new BufferAttribute(nextIdx, 1))
  } else {
    const count = posAttr.count
    const posArr = new Float32Array(count * 3)
    const normArr = normAttr ? new Float32Array(count * 3) : null
    const uvArr = uvAttr ? new Float32Array(count * 2) : null

    for (let i = 0; i + 2 < count; i += 3) {
      const order = [i, i + 2, i + 1]
      for (let k = 0; k < 3; k++) {
        const dst = i + k
        const src = order[k]
        posArr[dst * 3] = -posAttr.getX(src)
        posArr[dst * 3 + 1] = posAttr.getY(src)
        posArr[dst * 3 + 2] = posAttr.getZ(src)
        if (normArr && normAttr) {
          normArr[dst * 3] = -normAttr.getX(src)
          normArr[dst * 3 + 1] = normAttr.getY(src)
          normArr[dst * 3 + 2] = normAttr.getZ(src)
        }
        if (uvArr && uvAttr) {
          uvArr[dst * 2] = uvAttr.getX(src)
          uvArr[dst * 2 + 1] = uvAttr.getY(src)
        }
      }
    }
    out.setAttribute('position', new BufferAttribute(posArr, 3))
    if (normArr) out.setAttribute('normal', new BufferAttribute(normArr, 3))
    if (uvArr) out.setAttribute('uv', new BufferAttribute(uvArr, 2))
  }

  out.computeBoundingBox()
  out.computeBoundingSphere()
  return out
}

interface ChunkEntry {
  readonly group: Group
  readonly meshes: InstancedMesh[]
  readonly ownedShells: BufferGeometry[]
  readonly placementMap: Map<InstancedMesh, readonly SynthesisPlacement[]>
  readonly instanceCount: number
}

/**
 * Instanced three.js view for dual-grid volume placements supporting:
 * - per-instance `aTint`, `aWear`, `aEmission` `InstancedBufferAttribute`s (zero material variants),
 * - mirrored-winding-safe negative-scale handling,
 * - chunked (`16×8×16`) incremental rebuilds, and
 * - raycast `(mesh, instanceId) -> SynthesisPlacement` lookup.
 */
export class VolumeInstancedView {
  /** Root `Group` to attach to your three.js scene. */
  readonly object: Group
  private viewOptions: InstancedSynthesisOptions
  private readonly chunks = new Map<string, ChunkEntry>()
  private readonly mirroredGeoCache = new WeakMap<BufferGeometry, BufferGeometry>()
  private readonly ownedMirroredGeos = new Set<BufferGeometry>()
  private isDisposed = false

  /** Create a new volume instanced view with optional shadow / culling flags. */
  constructor(options?: Partial<InstancedSynthesisOptions>) {
    this.object = new Group()
    this.object.name = 'VolumeInstancedView'
    this.viewOptions = { ...DEFAULT_INSTANCED_VIEW_OPTIONS, ...options }
  }

  /** All active `InstancedMesh` objects across all mounted chunks. */
  get meshes(): InstancedMesh[] {
    const out: InstancedMesh[] = []
    for (const chunk of this.chunks.values()) {
      for (let i = 0; i < chunk.meshes.length; i++) out.push(chunk.meshes[i])
    }
    return out
  }

  /** Total `InstancedMesh` draw calls across all chunks. */
  get drawCallCount(): number {
    let n = 0
    for (const chunk of this.chunks.values()) n += chunk.meshes.length
    return n
  }

  /** Total instances rendered across all chunks. */
  get instanceCount(): number {
    let n = 0
    for (const chunk of this.chunks.values()) n += chunk.instanceCount
    return n
  }

  /** Number of currently mounted non-empty spatial chunks. */
  get chunkCount(): number {
    return this.chunks.size
  }

  /** Whether {@link dispose} has been called. */
  get disposed(): boolean {
    return this.isDisposed
  }

  /** Rebuild the entire view from a flat list of {@link SynthesisPlacement} items (stored in one chunk `'all'`). */
  setPlacements(placements: readonly SynthesisPlacement[], library: AssetLibrary): void {
    if (this.isDisposed) return
    this.clearAllChunks()
    if (placements.length === 0) return
    this.mountChunk('all', placements, library)
  }

  /** Replace all chunks with a chunked list from {@link buildVolumeChunks}. */
  setChunks(chunks: readonly VolumeChunk[], library: AssetLibrary): void {
    if (this.isDisposed) return
    this.clearAllChunks()
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i]
      if (c.placements.length > 0) {
        this.mountChunk(c.key, c.placements, library)
      }
    }
  }

  /** Incrementally replace (or remove if empty) a single spatial chunk by `key`. */
  updateChunk(key: string, placements: readonly SynthesisPlacement[], library: AssetLibrary): void {
    if (this.isDisposed) return
    this.removeChunk(key)
    if (placements.length > 0) {
      this.mountChunk(key, placements, library)
    }
  }

  /** Resolve a raycast `(mesh, instanceId)` hit back to its originating {@link SynthesisPlacement}. */
  getPlacementForInstance(mesh: InstancedMesh, instanceId: number): SynthesisPlacement | undefined {
    for (const chunk of this.chunks.values()) {
      const list = chunk.placementMap.get(mesh)
      if (list) return list[instanceId]
    }
    return undefined
  }

  /** Update shadow / culling flags on all active meshes. */
  setRenderOptions(partial: Partial<InstancedSynthesisOptions>): void {
    this.viewOptions = { ...this.viewOptions, ...partial }
    for (const chunk of this.chunks.values()) {
      for (let i = 0; i < chunk.meshes.length; i++) {
        const m = chunk.meshes[i]
        m.castShadow = this.viewOptions.castShadow
        m.receiveShadow = this.viewOptions.receiveShadow
        m.frustumCulled = this.viewOptions.frustumCulled
      }
    }
  }

  /** Per-frame update hook (no-op for static instanced meshes). */
  update(): void {
    // Static instanced meshes require no per-frame CPU work.
  }

  /** Dispose all `InstancedMesh` wrappers and cached mirrored geometries without touching `library` (idempotent). */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    this.clearAllChunks()
    for (const g of this.ownedMirroredGeos) g.dispose()
    this.ownedMirroredGeos.clear()
  }

  private getMirroredGeometry(source: BufferGeometry): BufferGeometry {
    let cached = this.mirroredGeoCache.get(source)
    if (!cached) {
      cached = buildMirroredGeometry(source)
      this.mirroredGeoCache.set(source, cached)
      this.ownedMirroredGeos.add(cached)
    }
    return cached
  }

  private mountChunk(key: string, placements: readonly SynthesisPlacement[], library: AssetLibrary): void {
    // Bucket placements by `(assetId, isMirrored)` so negative-determinant instances use mirrored-winding geometry
    // with the exact same shared material (zero material variants!).
    const buckets = new Map<
      string,
      { readonly assetId: string; readonly mirrored: boolean; readonly items: SynthesisPlacement[] }
    >()
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i]
      const sx = p.scale ? p.scale[0] : 1
      const sy = p.scale ? p.scale[1] : 1
      const sz = p.scale ? p.scale[2] : 1
      const mirrored = sx * sy * sz < 0
      const bKey = mirrored ? `${p.assetId}#M` : p.assetId
      let bucket = buckets.get(bKey)
      if (!bucket) {
        bucket = { assetId: p.assetId, mirrored, items: [] }
        buckets.set(bKey, bucket)
      }
      bucket.items.push(p)
    }

    const group = new Group()
    group.name = `VolumeChunk(${key})`
    const meshes: InstancedMesh[] = []
    const ownedShells: BufferGeometry[] = []
    const placementMap = new Map<InstancedMesh, readonly SynthesisPlacement[]>()
    let totalInstances = 0

    const pos = new Vector3()
    const euler = new Euler(0, 0, 0, 'XYZ')
    const quat = new Quaternion()
    const scale = new Vector3()
    const placementMat = new Matrix4()
    const finalMat = new Matrix4()
    const partBox = new Box3()
    const meshBox = new Box3()

    for (const bucket of buckets.values()) {
      const loaded = library.get(bucket.assetId)
      if (!loaded || loaded.parts.length === 0) continue
      const list = bucket.items
      const count = list.length

      // Build shared per-instance attribute typed arrays for this bucket.
      const tintArr = new Float32Array(count * 3)
      const wearArr = new Float32Array(count)
      const emissionArr = new Float32Array(count)
      for (let i = 0; i < count; i++) {
        const meta = list[i].meta
        tintArr[i * 3] = typeof meta?.tintR === 'number' ? meta.tintR : 1
        tintArr[i * 3 + 1] = typeof meta?.tintG === 'number' ? meta.tintG : 1
        tintArr[i * 3 + 2] = typeof meta?.tintB === 'number' ? meta.tintB : 1
        wearArr[i] = typeof meta?.wear === 'number' ? meta.wear : 0
        emissionArr[i] = typeof meta?.emission === 'number' ? meta.emission : 0
      }

      for (let partIdx = 0; partIdx < loaded.parts.length; partIdx++) {
        const part = loaded.parts[partIdx]
        const baseGeo = bucket.mirrored ? this.getMirroredGeometry(part.geometry) : part.geometry
        const shell = createInstancedGeometryShell(baseGeo)
        shell.setAttribute(VOLUME_INSTANCE_ATTRIBUTES.tint, new InstancedBufferAttribute(tintArr, 3))
        shell.setAttribute(VOLUME_INSTANCE_ATTRIBUTES.wear, new InstancedBufferAttribute(wearArr, 1))
        shell.setAttribute(VOLUME_INSTANCE_ATTRIBUTES.emission, new InstancedBufferAttribute(emissionArr, 1))
        ownedShells.push(shell)

        const mesh = new InstancedMesh(shell, part.material, count)
        mesh.name = `${bucket.assetId}${bucket.mirrored ? '#M' : ''}#${partIdx}`
        mesh.castShadow = this.viewOptions.castShadow
        mesh.receiveShadow = this.viewOptions.receiveShadow
        mesh.frustumCulled = this.viewOptions.frustumCulled

        const geoBox = shell.boundingBox
        meshBox.makeEmpty()

        for (let i = 0; i < count; i++) {
          const item = list[i]
          pos.set(item.position[0], item.position[1], item.position[2])
          euler.set(item.rotation[0], item.rotation[1], item.rotation[2], 'XYZ')
          quat.setFromEuler(euler)
          if (item.scale) {
            // For mirrored buckets, X-mirror is baked into baseGeo so we use positive scale magnitude.
            scale.set(bucket.mirrored ? Math.abs(item.scale[0]) : item.scale[0], item.scale[1], item.scale[2])
          } else {
            scale.set(1, 1, 1)
          }
          placementMat.compose(pos, quat, scale)
          finalMat.multiplyMatrices(placementMat, part.localMatrix)
          mesh.setMatrixAt(i, finalMat)
          if (geoBox) {
            partBox.copy(geoBox).applyMatrix4(finalMat)
            meshBox.union(partBox)
          }
        }

        mesh.instanceMatrix.needsUpdate = true
        if (!meshBox.isEmpty()) {
          mesh.boundingBox = meshBox.clone()
          const sphere = new Sphere()
          meshBox.getBoundingSphere(sphere)
          mesh.boundingSphere = sphere
        }

        group.add(mesh)
        meshes.push(mesh)
        placementMap.set(mesh, list)
        totalInstances += count
      }
    }

    this.object.add(group)
    this.chunks.set(key, { group, meshes, ownedShells, placementMap, instanceCount: totalInstances })
  }

  private removeChunk(key: string): void {
    const entry = this.chunks.get(key)
    if (!entry) return
    this.object.remove(entry.group)
    for (let i = 0; i < entry.meshes.length; i++) {
      entry.meshes[i].dispose()
    }
    for (let i = 0; i < entry.ownedShells.length; i++) {
      // Do not dispose shared vertex buffers owned by library; clear attributes before disposing shell wrapper.
      const shell = entry.ownedShells[i]
      shell.deleteAttribute(VOLUME_INSTANCE_ATTRIBUTES.tint)
      shell.deleteAttribute(VOLUME_INSTANCE_ATTRIBUTES.wear)
      shell.deleteAttribute(VOLUME_INSTANCE_ATTRIBUTES.emission)
      shell.dispose()
    }
    this.chunks.delete(key)
  }

  private clearAllChunks(): void {
    for (const key of [...this.chunks.keys()]) {
      this.removeChunk(key)
    }
  }
}

/** Options for {@link VolumeBuildingModel}. */
export interface VolumeBuildingModelOptions extends DetailSolveOptions, Partial<InstancedSynthesisOptions> {
  /** Optional async worker solver client (when omitted, solves synchronously via {@link VolumeDetailSession}). */
  readonly workerClient?: VolumeSolverClient
}

/**
 * High-level imperative three.js controller uniting {@link VolumeGrid}, {@link VolumeDetailSession},
 * {@link VolumeInstancedView} (`16×8×16` chunking + per-instance attributes), and greedy box colliders.
 */
export class VolumeBuildingModel {
  /** Underlying occupancy lattice. */
  readonly grid: VolumeGrid
  /** Stateful configuration + detail WFC session. */
  readonly session: VolumeDetailSession
  /** Instanced chunked three.js view. */
  readonly view: VolumeInstancedView
  /** Loaded architectural asset library. */
  readonly library: AssetLibrary
  private readonly ownsLibrary: boolean
  private readonly workerClient?: VolumeSolverClient
  private isDisposed = false

  /** Create a `VolumeBuildingModel` synchronously and run the initial full solve. */
  constructor(
    grid: VolumeGrid,
    configSet: ConfigSetManifest,
    library: AssetLibrary,
    options: VolumeBuildingModelOptions = {},
    ownsLibrary = false
  ) {
    this.grid = grid
    this.library = library
    this.ownsLibrary = ownsLibrary
    this.workerClient = options.workerClient
    this.session = new VolumeDetailSession(grid, configSet, options)
    this.view = new VolumeInstancedView({
      castShadow: options.castShadow,
      receiveShadow: options.receiveShadow,
      frustumCulled: options.frustumCulled
    })
    this.view.object.name = `VolumeBuildingModel(${configSet.name ?? 'configset'})`
    this.solveFull()
  }

  /**
   * Async factory: fetch `configSetUrl` (or try each candidate URL in order) and load GLB assets,
   * falling back automatically to `fallbackConfigSet` + synthetic architectural grey meshes if absent or failing.
   */
  static async createWithFallback(
    grid: VolumeGrid,
    configSetUrl: string | readonly string[] | null,
    fallbackConfigSet: ConfigSetManifest,
    options: VolumeBuildingModelOptions = {}
  ): Promise<{
    readonly model: VolumeBuildingModel
    readonly usedFallback: boolean
    readonly loadedUrl: string | null
  }> {
    const candidates =
      typeof configSetUrl === 'string'
        ? [configSetUrl]
        : Array.isArray(configSetUrl)
          ? configSetUrl.filter((u): u is string => typeof u === 'string' && u.length > 0)
          : []
    for (const url of candidates) {
      try {
        const manifest = await loadConfigSetManifest(url)
        const baseUrl = url.includes('/') ? url.slice(0, url.lastIndexOf('/') + 1) : ''
        const library = await loadConfigSetAssetLibrary(manifest, { baseUrl })
        return {
          model: new VolumeBuildingModel(grid, manifest, library, options, true),
          usedFallback: false,
          loadedUrl: url
        }
      } catch {
        // Try next candidate URL or fall through to synthetic architectural grey fallback.
      }
    }
    const library = createSyntheticConfigSetAssetLibrary(fallbackConfigSet)
    return {
      model: new VolumeBuildingModel(grid, fallbackConfigSet, library, options, true),
      usedFallback: true,
      loadedUrl: null
    }
  }

  /** Root `Group` to attach to your three.js scene. */
  get object(): Group {
    return this.view.object
  }

  /** Most recent solved state. */
  get solution(): DetailSolution | null {
    return this.session.solution
  }

  /** Whether {@link dispose} has been called. */
  get disposed(): boolean {
    return this.isDisposed
  }

  /** Run a full solve and rebuild all non-empty chunks. */
  solveFull(): DetailSolution {
    const sol = this.session.solveFull()
    const chunks = buildVolumeChunks(sol, this.session.compiled, this.session.options)
    this.view.setChunks(chunks, this.library)
    return sol
  }

  /** Run an async full solve via {@link VolumeSolverClient} (falls back to sync when no worker is attached). */
  async solveFullAsync(): Promise<DetailSolution> {
    if (!this.workerClient) return this.solveFull()
    const sol = await this.workerClient.solve(this.grid, this.session.compiled.manifest, this.session.options)
    if (this.isDisposed) return sol
    this.session.adoptSolution(sol)
    this.grid.clearDirty()
    const chunks = buildVolumeChunks(sol, this.session.compiled, this.session.options)
    this.view.setChunks(chunks, this.library)
    return sol
  }

  /** Apply pending `grid` edits incrementally and rebuild ONLY the affected `16×8×16` chunks. */
  applyIncremental(): {
    readonly solution: DetailSolution
    readonly recomputedConfigSpots: number
    readonly updatedChunkKeys: readonly string[]
  } {
    const res = this.session.solveIncremental()
    if (!res.invalidatedBounds) {
      return { solution: res.solution, recomputedConfigSpots: res.recomputedConfigSpots, updatedChunkKeys: [] }
    }
    const updatedChunkKeys = this.rebuildDirtyChunks(res.solution, res.invalidatedBounds)
    return { solution: res.solution, recomputedConfigSpots: res.recomputedConfigSpots, updatedChunkKeys }
  }

  /** Edit a single volume point and update incrementally in one call. */
  setPoint(
    x: number,
    y: number,
    z: number,
    value: number | boolean
  ): {
    readonly changed: boolean
    readonly solution: DetailSolution | null
    readonly recomputedConfigSpots: number
  } {
    const changed = this.grid.set(x, y, z, value)
    if (!changed) {
      return { changed: false, solution: this.session.solution, recomputedConfigSpots: 0 }
    }
    const res = this.applyIncremental()
    return { changed: true, solution: res.solution, recomputedConfigSpots: res.recomputedConfigSpots }
  }

  /** Update solve options (e.g. seed, rules) and re-solve. */
  setOptions(partial: Partial<DetailSolveOptions>): DetailSolution {
    this.session.setOptions(partial)
    return this.solveFull()
  }

  /** Build greedy-merged 3D box colliders aligned with the rendered volume. */
  getColliders(): VolumeColliderBox[] {
    return buildGreedyColliders(this.grid, {
      cellSize: this.session.compiled.manifest.cellSize,
      origin: this.session.options.origin,
      centerFootprint: this.session.options.centerFootprint
    })
  }

  /** Per-frame update hook. */
  update(): void {
    this.view.update()
  }

  /** Dispose all instanced meshes and (if owned) the underlying {@link AssetLibrary} (idempotent). */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    this.view.dispose()
    if (this.ownsLibrary) {
      this.library.dispose()
    }
  }

  private rebuildDirtyChunks(solution: DetailSolution, dirtySpotBounds: VolumeBounds): string[] {
    const chunkSize = this.session.options.chunkSize ?? DEFAULT_CHUNK_SIZE
    const [cw, ch, cd] = chunkSize
    const [sx, sy, sz] = solution.spotDims
    const cx0 = Math.max(0, Math.floor(dirtySpotBounds.min[0] / cw))
    const cy0 = Math.max(0, Math.floor(dirtySpotBounds.min[1] / ch))
    const cz0 = Math.max(0, Math.floor(dirtySpotBounds.min[2] / cd))
    const cx1 = Math.min(Math.ceil(sx / cw) - 1, Math.floor(dirtySpotBounds.max[0] / cw))
    const cy1 = Math.min(Math.ceil(sy / ch) - 1, Math.floor(dirtySpotBounds.max[1] / ch))
    const cz1 = Math.min(Math.ceil(sz / cd) - 1, Math.floor(dirtySpotBounds.max[2] / cd))

    const updated: string[] = []
    for (let cy = cy0; cy <= cy1; cy++) {
      const y0 = cy * ch
      const y1 = Math.min(sy - 1, y0 + ch - 1)
      for (let cz = cz0; cz <= cz1; cz++) {
        const z0 = cz * cd
        const z1 = Math.min(sz - 1, z0 + cd - 1)
        for (let cx = cx0; cx <= cx1; cx++) {
          const x0 = cx * cw
          const x1 = Math.min(sx - 1, x0 + cw - 1)
          const key = `${cx},${cy},${cz}`
          const placements = detailSolutionToPlacements(solution, this.session.compiled, this.session.options, {
            min: [x0, y0, z0],
            max: [x1, y1, z1]
          })
          this.view.updateChunk(key, placements, this.library)
          updated.push(key)
        }
      }
    }
    return updated
  }
}
