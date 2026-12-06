/**
 * Generator-agnostic instanced three.js renderer shared by tile-based WFC (ticket 42)
 * and future grid-free graph grammars (ticket 44).
 *
 * Emits one `InstancedMesh` per `(assetId, material)` part, sets explicit bounding boxes
 * and bounding spheres, and disposes cleanly without touching caller-owned library assets.
 */
import { Box3, Euler, Group, InstancedMesh, Matrix4, Quaternion, Sphere, Vector3 } from 'three/webgpu'
import type { SynthesisPlacement } from '../core/base.ts'
import type { AssetLibrary } from './assets.ts'

/** Shadow and culling options for {@link InstancedSynthesisView}. */
export interface InstancedSynthesisOptions {
  /** Whether instanced meshes cast shadows (default `true`). */
  castShadow: boolean
  /** Whether instanced meshes receive shadows (default `true`). */
  receiveShadow: boolean
  /** Whether frustum culling is enabled using explicit computed bounding spheres (default `true`). */
  frustumCulled: boolean
}

/** Default rendering options for {@link InstancedSynthesisView}. */
export const DEFAULT_INSTANCED_VIEW_OPTIONS: InstancedSynthesisOptions = {
  castShadow: true,
  receiveShadow: true,
  frustumCulled: true
}

/**
 * Imperative three.js view rendering any list of {@link SynthesisPlacement} items
 * against an {@link AssetLibrary} using one `InstancedMesh` per `(assetId, material)`.
 */
export class InstancedSynthesisView {
  /** Root `Group` to add to your three.js scene. */
  readonly object: Group
  private instancedMeshes: InstancedMesh[] = []
  private totalInstances = 0
  private viewOptions: InstancedSynthesisOptions
  private isDisposed = false

  /** Create a new instanced synthesis view with optional shadow / culling flags. */
  constructor(options?: Partial<InstancedSynthesisOptions>) {
    this.object = new Group()
    this.object.name = 'InstancedSynthesisView'
    this.viewOptions = { ...DEFAULT_INSTANCED_VIEW_OPTIONS, ...options }
  }

  /** Active `InstancedMesh` children currently attached to {@link object}. */
  get meshes(): readonly InstancedMesh[] {
    return this.instancedMeshes
  }

  /** Number of `InstancedMesh` draw calls currently built. */
  get drawCallCount(): number {
    return this.instancedMeshes.length
  }

  /** Total number of rendered instances across all `(asset, material)` meshes. */
  get instanceCount(): number {
    return this.totalInstances
  }

  /** Whether {@link dispose} has been called on this view. */
  get disposed(): boolean {
    return this.isDisposed
  }

  /**
   * Rebuild all `InstancedMesh` draw calls from `placements` and `library`.
   * Disposes previous `InstancedMesh` wrappers while leaving `library` intact.
   */
  setPlacements(placements: readonly SynthesisPlacement[], library: AssetLibrary): void {
    if (this.isDisposed) return
    this.clearMeshes()
    if (placements.length === 0) return

    // Bucket placements by assetId so each (asset, material) maps to one InstancedMesh.
    const byAsset = new Map<string, SynthesisPlacement[]>()
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i]
      let list = byAsset.get(p.assetId)
      if (!list) {
        list = []
        byAsset.set(p.assetId, list)
      }
      list.push(p)
    }

    const pos = new Vector3()
    const euler = new Euler(0, 0, 0, 'XYZ')
    const quat = new Quaternion()
    const scale = new Vector3()
    const placementMat = new Matrix4()
    const finalMat = new Matrix4()
    const partBox = new Box3()
    const meshBox = new Box3()

    for (const [assetId, list] of byAsset) {
      const loaded = library.get(assetId)
      if (!loaded || loaded.parts.length === 0) continue

      for (let partIdx = 0; partIdx < loaded.parts.length; partIdx++) {
        const part = loaded.parts[partIdx]
        const mesh = new InstancedMesh(part.geometry, part.material, list.length)
        mesh.name = `${assetId}#${partIdx}`
        mesh.castShadow = this.viewOptions.castShadow
        mesh.receiveShadow = this.viewOptions.receiveShadow
        mesh.frustumCulled = this.viewOptions.frustumCulled

        if (!part.geometry.boundingBox) part.geometry.computeBoundingBox()
        const geoBox = part.geometry.boundingBox
        meshBox.makeEmpty()

        for (let i = 0; i < list.length; i++) {
          const item = list[i]
          pos.set(item.position[0], item.position[1], item.position[2])
          euler.set(item.rotation[0], item.rotation[1], item.rotation[2], 'XYZ')
          quat.setFromEuler(euler)
          if (item.scale) {
            scale.set(item.scale[0], item.scale[1], item.scale[2])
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

        this.object.add(mesh)
        this.instancedMeshes.push(mesh)
        this.totalInstances += list.length
      }
    }
  }

  /** Update shadow and frustum culling flags on existing meshes without rebuilding instance matrices. */
  setRenderOptions(partial: Partial<InstancedSynthesisOptions>): void {
    this.viewOptions = { ...this.viewOptions, ...partial }
    for (let i = 0; i < this.instancedMeshes.length; i++) {
      const mesh = this.instancedMeshes[i]
      mesh.castShadow = this.viewOptions.castShadow
      mesh.receiveShadow = this.viewOptions.receiveShadow
      mesh.frustumCulled = this.viewOptions.frustumCulled
    }
  }

  /** Per-frame update hook (no-op for static instanced geometry; present for repo convention parity). */
  update(): void {
    // Static instanced meshes require no per-frame CPU work.
  }

  /** Dispose all `InstancedMesh` instances and detach them from {@link object} (idempotent). */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    this.clearMeshes()
  }

  private clearMeshes(): void {
    for (let i = 0; i < this.instancedMeshes.length; i++) {
      const mesh = this.instancedMeshes[i]
      this.object.remove(mesh)
      mesh.dispose()
    }
    this.instancedMeshes = []
    this.totalInstances = 0
  }
}
