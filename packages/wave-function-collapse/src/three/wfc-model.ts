/**
 * Imperative three.js wrapper combining {@link WaveFunctionCollapseSolver},
 * {@link AssetLibrary} loading and {@link InstancedSynthesisView} rendering.
 *
 * Follows repo conventions: parametric JSON options, `set`/`reset`, `.object`,
 * `update()`, `dispose()`, and `static create()` for async GLB loading.
 */
import type { Group } from 'three/webgpu'
import type { SynthesisResult, SynthesisStatus } from '../core/base.ts'
import type { TilesetManifest } from '../core/contract.ts'
import {
  DEFAULT_WFC_OPTIONS,
  WaveFunctionCollapseSolver,
  type WFCGridResult,
  type WFCSolverOptions
} from '../core/wfc-solver.ts'
import {
  createSyntheticBuildingAssetLibrary,
  loadAssetLibrary,
  loadTilesetManifest,
  type AssetLibrary,
  type LoadAssetLibraryOptions
} from './assets.ts'
import { InstancedSynthesisView } from './instancing.ts'

/** Options for {@link WFCModel}. Plain JSON (except optional function footprints / custom constraints). */
export interface WFCModelOptions extends WFCSolverOptions {
  /** Whether instanced tile meshes cast shadows (default `true`). */
  castShadow: boolean
  /** Whether instanced tile meshes receive shadows (default `true`). */
  receiveShadow: boolean
  /** Whether frustum culling is enabled on instanced meshes (default `true`). */
  frustumCulled: boolean
}

/** Default plain-JSON options for {@link WFCModel}. */
export const DEFAULT_WFC_MODEL_OPTIONS: WFCModelOptions = {
  ...DEFAULT_WFC_OPTIONS,
  castShadow: true,
  receiveShadow: true,
  frustumCulled: true
}

/** Summary statistics reported by {@link WFCModel.stats}. */
export interface WFCModelStats {
  /** Last solve outcome. */
  readonly status: SynthesisStatus
  /** Wall-clock duration of the last solve in milliseconds. */
  readonly solveMs: number
  /** Number of collapse steps executed in the last solve. */
  readonly steps: number
  /** Number of backtracks performed in the last solve. */
  readonly backtracks: number
  /** Number of restarts performed in the last solve. */
  readonly restarts: number
  /** Number of non-air tile placements generated. */
  readonly placements: number
  /** Number of `InstancedMesh` draw calls currently built. */
  readonly drawCalls: number
  /** Total instances across all `InstancedMesh` draw calls. */
  readonly instances: number
}

const RENDER_ONLY_KEYS = new Set(['castShadow', 'receiveShadow', 'frustumCulled'])

/**
 * Imperative three.js 3D Wave Function Collapse building / structure generator.
 *
 * Add {@link object} to your scene, call {@link set} or {@link reset} to regenerate
 * live, and call {@link dispose} when finished.
 */
export class WFCModel {
  /** Underlying pure-TypeScript WFC solver. */
  readonly solver: WaveFunctionCollapseSolver
  /** Shared instanced renderer drawing one `InstancedMesh` per `(tile, material)`. */
  readonly view: InstancedSynthesisView
  /** Loaded tile asset library. */
  readonly library: AssetLibrary
  private readonly ownsLibrary: boolean
  private currentOptions: WFCModelOptions
  private lastResult: SynthesisResult<WFCGridResult> | null = null
  private isDisposed = false

  /**
   * Construct a `WFCModel` synchronously from a manifest and an already-loaded {@link AssetLibrary}.
   * Set `ownsLibrary = true` to transfer disposal ownership of `library` to this model.
   */
  constructor(
    manifest: TilesetManifest,
    library: AssetLibrary,
    options?: Partial<WFCModelOptions>,
    ownsLibrary = false
  ) {
    this.library = library
    this.ownsLibrary = ownsLibrary
    this.currentOptions = { ...DEFAULT_WFC_MODEL_OPTIONS, ...options }
    this.solver = new WaveFunctionCollapseSolver(manifest, this.currentOptions)
    this.view = new InstancedSynthesisView({
      castShadow: this.currentOptions.castShadow,
      receiveShadow: this.currentOptions.receiveShadow,
      frustumCulled: this.currentOptions.frustumCulled
    })
    this.view.object.name = `WFCModel(${manifest.name})`
    this.solve()
  }

  /**
   * Async factory: fetch `manifestUrl`, load all tile GLBs via `GLTFLoader` (relative to `manifestUrl`
   * unless `loaderOptions.baseUrl` is given), solve and return a ready-to-add {@link WFCModel}.
   */
  static async create(
    manifestUrl: string,
    options?: Partial<WFCModelOptions>,
    loaderOptions?: LoadAssetLibraryOptions & { readonly fetch?: typeof fetch }
  ): Promise<WFCModel> {
    const manifest = await loadTilesetManifest(manifestUrl, { fetch: loaderOptions?.fetch })
    const defaultBase = manifestUrl.includes('/') ? manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1) : ''
    const library = await loadAssetLibrary(manifest, {
      ...loaderOptions,
      baseUrl: loaderOptions?.baseUrl ?? defaultBase
    })
    return new WFCModel(manifest, library, options, true)
  }

  /**
   * Async factory: fetch `manifestUrl` (or try each candidate URL in order), load all tile GLBs via
   * `GLTFLoader`, and fall back automatically to `fallbackManifest` + procedural synthetic meshes if absent or failing.
   */
  static async createWithFallback(
    manifestUrl: string | readonly string[] | null,
    fallbackManifest: TilesetManifest,
    options?: Partial<WFCModelOptions>,
    loaderOptions?: LoadAssetLibraryOptions & { readonly fetch?: typeof fetch }
  ): Promise<{
    readonly model: WFCModel
    readonly usedFallback: boolean
    readonly loadedUrl: string | null
  }> {
    const candidates =
      typeof manifestUrl === 'string'
        ? [manifestUrl]
        : Array.isArray(manifestUrl)
          ? manifestUrl.filter((u): u is string => typeof u === 'string' && u.length > 0)
          : []
    for (const url of candidates) {
      try {
        const model = await WFCModel.create(url, options, loaderOptions)
        return { model, usedFallback: false, loadedUrl: url }
      } catch {
        // Try next candidate URL or fall through to synthetic tileset fallback.
      }
    }
    const library = createSyntheticBuildingAssetLibrary(fallbackManifest)
    return {
      model: new WFCModel(fallbackManifest, library, options, true),
      usedFallback: true,
      loadedUrl: null
    }
  }

  /** Root `Group` containing all instanced tile meshes; add this to your scene. */
  get object(): Group {
    return this.view.object
  }

  /** Current effective options snapshot. */
  get options(): Readonly<WFCModelOptions> {
    return this.currentOptions
  }

  /** Whether {@link dispose} has been called on this model. */
  get disposed(): boolean {
    return this.isDisposed
  }

  /**
   * Merge a partial options update. Re-solves and rebuilds instanced meshes only when
   * solver or layout options changed; render-only flags update in place.
   */
  set(partial: Partial<WFCModelOptions>): this {
    if (this.isDisposed) return this
    const keys = Object.keys(partial)
    if (keys.length === 0) return this
    this.currentOptions = { ...this.currentOptions, ...partial }
    this.view.setRenderOptions({
      castShadow: this.currentOptions.castShadow,
      receiveShadow: this.currentOptions.receiveShadow,
      frustumCulled: this.currentOptions.frustumCulled
    })
    const needsSolve = keys.some((k) => !RENDER_ONLY_KEYS.has(k))
    if (needsSolve) {
      this.solver.set(this.currentOptions)
      this.solve()
    }
    return this
  }

  /** Reset options to {@link DEFAULT_WFC_MODEL_OPTIONS} overlaid with `options` and re-solve. */
  reset(options?: Partial<WFCModelOptions>): this {
    if (this.isDisposed) return this
    this.currentOptions = options ? { ...DEFAULT_WFC_MODEL_OPTIONS, ...options } : { ...DEFAULT_WFC_MODEL_OPTIONS }
    this.view.setRenderOptions({
      castShadow: this.currentOptions.castShadow,
      receiveShadow: this.currentOptions.receiveShadow,
      frustumCulled: this.currentOptions.frustumCulled
    })
    this.solver.reset(this.currentOptions)
    this.solve()
    return this
  }

  /** Run the WFC solver with current options and rebuild the instanced meshes. */
  solve(): SynthesisResult<WFCGridResult> {
    const res = this.solver.solve(this.currentOptions)
    this.lastResult = res
    this.view.setPlacements(res.placements, this.library)
    return res
  }

  /** Return the most recent {@link SynthesisResult}, or `null` before first solve. */
  result(): SynthesisResult<WFCGridResult> | null {
    return this.lastResult
  }

  /** Return compact solve and rendering telemetry. */
  stats(): WFCModelStats {
    const r = this.lastResult
    return {
      status: r?.status ?? 'contradiction',
      solveMs: r?.stats.elapsedMs ?? 0,
      steps: r?.stats.steps ?? 0,
      backtracks: r?.stats.backtracks ?? 0,
      restarts: r?.stats.restarts ?? 0,
      placements: r?.placements.length ?? 0,
      drawCalls: this.view.drawCallCount,
      instances: this.view.instanceCount
    }
  }

  /** Per-frame update hook (repo convention). */
  update(): void {
    this.view.update()
  }

  /** Dispose instanced meshes and (if owned by this model) the underlying {@link AssetLibrary}. */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    this.view.dispose()
    if (this.ownsLibrary) {
      this.library.dispose()
    }
  }
}
