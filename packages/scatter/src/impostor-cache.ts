import type { Material, Node, Object3D, Renderer, Sphere } from 'three/webgpu'
import {
  createImpostorShell,
  dilateImpostorViews,
  type Impostor,
  type ImpostorOptions,
  type ImpostorPixels,
  type ImpostorViews,
  readViews,
  renderViews,
  writeViews
} from './impostor.ts'
import { hashString } from './random.ts'

/** Bump when what a bake writes changes for the same inputs, so caches drop atlases baked before. */
export const IMPOSTOR_BAKE_VERSION = 1

/** Where baked impostor atlases are kept between visits: one entry per `name`, valid while its `key` matches. */
export interface ImpostorCache {
  get(name: string, key: string): Promise<ImpostorPixels | undefined>
  put(name: string, key: string, pixels: ImpostorPixels): Promise<void>
}

/** What a {@link createLazyImpostor} bakes, built only when no cached atlas fits. */
export interface ImpostorSource {
  object: Object3D
  /** Same as `bakeImpostor`'s `mask`. */
  mask?: (source: Material) => Node<'float'> | number
  /** Frees what `build` made for the bake (materials), once the views are rendered. */
  dispose?(): void
}

export interface LazyImpostorOptions {
  /** Object-space bounding sphere of what `build` returns (`impostorBounds(object)`): the quad is framed on it. */
  bounds: Sphere
  impostor?: Partial<ImpostorOptions>
  /** Builds the object to bake; called when the impostor is first drawn, unless the cache has its atlases. */
  build(): ImpostorSource
  /**
   * Keeps the bake between visits: `name` names the slot (e.g. species and variant), `key` everything the bake
   * depends on (parameters, code version); the atlas options, backend and {@link IMPOSTOR_BAKE_VERSION} are added.
   */
  cache?: { store: ImpostorCache | null; name: string; key: string }
  /** Most bytes uploaded per frame while filling the atlases from the cache. Default 128 KB. */
  uploadBytes?: number
  /** Seconds the impostor takes to dither in once its atlases are filled. Default 0.6. */
  fadeIn?: number
}

/** Counters of every lazy impostor so far, for probes and tests. */
export const impostorStats = {
  /** Impostors baked from their meshes. */
  baked: 0,
  /** Impostors filled from the cache. */
  cached: 0,
  /** Milliseconds from request to filled atlases, summed per kind (frames waited included). */
  bakeMs: 0,
  cacheMs: 0,
  /** Bytes uploaded for cached atlases, in total and the most in one frame. */
  uploaded: 0,
  maxFrameUpload: 0,
  /** Requests waiting or running. */
  pending: 0
}

/** Waits for the next frame (a timer where there is no `requestAnimationFrame`). Replaceable for tests. */
export let nextFrame = (): Promise<void> =>
  new Promise((resolve) =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)
  )

/** @internal Swaps the frame wait (tests). */
export function setNextFrame(wait: () => Promise<void>) {
  nextFrame = wait
}

/** Requests run one at a time per renderer, each starting a frame after the one before ended. */
const queues = new WeakMap<object, Promise<void>>()
const requests = new WeakMap<object, (renderer: Renderer) => Promise<void>>()

/**
 * Starts filling a {@link createLazyImpostor} now instead of when it is first drawn (it still waits its turn); resolves
 * once its atlases are filled (or it failed or was disposed). Resolves at once for any other impostor.
 */
export function requestImpostor(impostor: Pick<Impostor, 'material'>, renderer: Renderer): Promise<void> {
  return requests.get(impostor.material)?.(renderer) ?? Promise.resolve()
}

/** Lazy impostors not yet requested (weak: one dropped without `dispose` is not kept, nor baked). */
const unrequested = new Set<WeakRef<object>>()

/**
 * Starts filling every {@link createLazyImpostor} not yet requested or disposed, drawn or not (each still waits its
 * turn), and returns how many requests are pending. For a loading screen: what the first view does not draw would
 * otherwise bake when the camera first turns to it, a few frames that each compile a bake material.
 */
export function requestAllImpostors(renderer: Renderer): number {
  for (const ref of unrequested) {
    const material = ref.deref()
    if (material) void requests.get(material)?.(renderer)
    else unrequested.delete(ref)
  }
  return impostorStats.pending
}

/**
 * An impostor (`ScatterLayer.impostor`) that bakes itself the first time it is drawn: until then, and while the bake
 * waits its turn, it draws nothing; once its atlases are filled it dithers in. With a `cache`, a later visit fills
 * the atlases from it instead (a few strips a frame), and a fresh bake is stored there. Cached and fresh atlases are
 * the same texels: both are dilated and mipmapped the same way from the same raw views.
 */
export function createLazyImpostor(options: LazyImpostorOptions): Impostor {
  const shell = createImpostorShell(options.bounds, options.impostor)
  const fadeMs = (options.fadeIn ?? 0.6) * 1000
  let state: 'idle' | 'loading' | 'ready' | 'failed' | 'disposed' = 'idle'
  let readyAt = 0
  let loaded: Promise<void> | null = null
  const ref = new WeakRef<object>(shell.impostor.material)
  unrequested.add(ref)
  const dispose = shell.impostor.material.dispose
  shell.impostor.material.dispose = () => {
    state = 'disposed'
    unrequested.delete(ref)
    dispose()
  }
  const request = (renderer: Renderer) => {
    if (loaded || state === 'disposed') return loaded ?? Promise.resolve()
    unrequested.delete(ref)
    state = 'loading'
    impostorStats.pending++
    loaded = (queues.get(renderer) ?? Promise.resolve())
      .then(nextFrame)
      .then(() => fill(renderer))
      .catch((err) => {
        if (state === 'loading') state = 'failed' // draws nothing; not retried every frame
        console.error('impostor bake failed', err)
      })
      .finally(() => impostorStats.pending--)
    queues.set(renderer, loaded)
    return loaded
  }
  requests.set(shell.impostor.material, request)
  shell.ready.value = 0
  shell.ready.onRenderUpdate(({ renderer }: { renderer: Renderer | null }) => {
    if (state === 'idle' && renderer) void request(renderer)
    return state === 'ready' ? Math.min(1, (performance.now() - readyAt) / fadeMs) : 0
  })

  const cancelled = () => state === 'disposed'

  async function fill(renderer: Renderer) {
    if (cancelled()) return
    const start = performance.now()
    const o = shell.options
    const cache = options.cache?.store ? options.cache : null
    const backend = (renderer as unknown as { backend?: { isWebGPUBackend?: boolean } }).backend?.isWebGPUBackend
      ? 'webgpu'
      : 'webgl'
    const key = cache && impostorCacheKey(IMPOSTOR_BAKE_VERSION, backend, o, cache.key)
    const stored = cache && key ? await cache.store!.get(cache.name, key) : undefined
    let views: ImpostorViews | null
    let fromCache = false
    if (stored?.size === o.size) {
      const rows = uploadRows(o.size, options.uploadBytes ?? 128 * 1024)
      views = await writeViews(renderer, stored, rows, countFrame(o.size * rows * 4), cancelled)
      fromCache = true
    } else {
      const source = options.build()
      try {
        views = cancelled() ? null : await renderViews(renderer, source.object, shell, source.mask)
      } finally {
        source.dispose?.()
      }
      if (views && cache && key) {
        const pixels = await readViews(renderer, views)
        cache.store!.put(cache.name, key, pixels).catch(() => {}) // a full disk only costs the next visit a bake
      }
    }
    if (!views) return
    try {
      if (!cancelled()) await dilateImpostorViews(renderer, views, shell)
    } finally {
      views.dispose()
    }
    if (cancelled()) return
    const ms = performance.now() - start
    if (fromCache) {
      impostorStats.cached++
      impostorStats.cacheMs += ms
    } else {
      impostorStats.baked++
      impostorStats.bakeMs += ms
    }
    state = 'ready'
    readyAt = performance.now()
  }

  return shell.impostor
}

/** Rows per uploaded strip: a power of two (so strips tile the atlas) within `bytes` per frame, at least one. */
export function uploadRows(size: number, bytes: number): number {
  let rows = 1
  while (rows * 2 <= size && rows * 2 * size * 4 <= bytes) rows *= 2
  return rows
}

/** A frame wait that counts the strip uploaded before it. */
function countFrame(bytes: number) {
  return () => {
    impostorStats.uploaded += bytes
    impostorStats.maxFrameUpload = Math.max(impostorStats.maxFrameUpload, bytes)
    return nextFrame()
  }
}

/** A short stable key of `parts` (JSON; functions by their source). */
export function impostorCacheKey(...parts: unknown[]): string {
  const json = JSON.stringify(parts, (_, v) => (typeof v === 'function' ? String(v) : v))
  return `${hashString(json).toString(36)}-${hashString(`${json.length}:${json}`).toString(36)}`
}

/**
 * An {@link ImpostorCache} in IndexedDB (one store, an entry per name: a new key overwrites the old atlas), or null
 * where there is no IndexedDB. Errors read as misses.
 */
export function indexedDBImpostorCache(database = 'threejs-worldgen-impostors'): ImpostorCache | null {
  if (typeof indexedDB === 'undefined') return null
  let db: Promise<IDBDatabase> | null = null
  const open = () =>
    (db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(database, 1)
      req.onupgradeneeded = () => req.result.createObjectStore('atlases')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    }))
  const run = <T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>) =>
    open().then(
      (d) =>
        new Promise<T>((resolve, reject) => {
          const req = op(d.transaction('atlases', mode).objectStore('atlases'))
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
    )
  return {
    async get(name, key) {
      const entry = await run('readonly', (s) => s.get(name)).catch(() => undefined)
      return entry?.key === key ? entry.pixels : undefined
    },
    async put(name, key, pixels) {
      await run('readwrite', (s) => s.put({ key, pixels }, name))
    }
  }
}
