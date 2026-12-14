import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoxGeometry, Mesh, MeshStandardNodeMaterial, type Renderer, Sphere, Vector3 } from 'three/webgpu'
import {
  type ImpostorCache,
  type ImpostorPixels,
  createLazyImpostor,
  impostorCacheKey,
  impostorStats,
  requestAllImpostors,
  requestImpostor
} from '../src/index.ts'
import { setNextFrame, uploadRows } from '../src/impostor-cache.ts'

/** A renderer stub that counts what a bake does: renders, readbacks and strip uploads (with their byte sizes). */
function stubRenderer(webgpu = true) {
  const log = { renders: 0, reads: 0, copies: [] as number[] }
  let target: unknown = null
  const renderer = {
    backend: { isWebGPUBackend: webgpu },
    autoClear: true,
    getRenderTarget: () => target,
    setRenderTarget(t: unknown) {
      target = t
    },
    getClearColor: (c: unknown) => c,
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    compileAsync: async () => {},
    render() {
      log.renders++
    },
    copyTextureToTexture(src: { image: { width: number; height: number } }) {
      log.copies.push(src.image.width * src.image.height * 4)
    },
    async readRenderTargetPixelsAsync(_t: unknown, _x: number, _y: number, w: number, h: number) {
      log.reads++
      return new Uint8Array(w * h * 4).fill(7)
    }
  } as unknown as Renderer
  return { renderer, log }
}

function memoryCache() {
  const entries = new Map<string, { key: string; pixels: ImpostorPixels }>()
  const cache: ImpostorCache = {
    async get(name, key) {
      const e = entries.get(name)
      return e?.key === key ? e.pixels : undefined
    },
    async put(name, key, pixels) {
      entries.set(name, { key, pixels })
    }
  }
  return { cache, entries }
}

const box = () => new Mesh(new BoxGeometry(), new MeshStandardNodeMaterial())

test('impostorCacheKey: stable for equal parts, different for any change (functions by their source)', () => {
  const a = impostorCacheKey('oak', { height: 15, leaf: [1, 2] }, 3, (x: number) => x + 1)
  assert.equal(
    a,
    impostorCacheKey('oak', { height: 15, leaf: [1, 2] }, 3, (x: number) => x + 1)
  )
  for (const other of [
    impostorCacheKey('beech', { height: 15, leaf: [1, 2] }, 3, (x: number) => x + 1),
    impostorCacheKey('oak', { height: 16, leaf: [1, 2] }, 3, (x: number) => x + 1),
    impostorCacheKey('oak', { height: 15, leaf: [1, 2] }, 4, (x: number) => x + 1),
    impostorCacheKey('oak', { height: 15, leaf: [1, 2] }, 3, (x: number) => x + 2)
  ])
    assert.notEqual(other, a)
})

test('uploadRows: power-of-two strips within the byte budget, at least one row, never past the atlas', () => {
  assert.equal(uploadRows(1024, 128 * 1024), 32) // 32 × 1024 × 4 = 128 KB
  assert.equal(uploadRows(512, 128 * 1024), 64)
  assert.equal(uploadRows(1024, 100), 1)
  assert.equal(uploadRows(64, 1 << 30), 64)
})

test('lazy impostor: nothing until requested, one bake at a time a frame apart, then the cache fills it with no bake', async () => {
  let frames = 0
  setNextFrame(async () => {
    frames++
  })
  const { cache, entries } = memoryCache()
  const bounds = new Sphere(new Vector3(), 1)
  const make = (name: string) => {
    let built = 0
    let freed = 0
    const impostor = createLazyImpostor({
      bounds,
      impostor: { size: 64, frames: 4 },
      build: () => {
        built++
        return { object: box(), dispose: () => freed++ }
      },
      cache: { store: cache, name, key: 'v1' }
    })
    return { impostor, built: () => built, freed: () => freed }
  }

  // First visit: two impostors bake one after the other (a frame before each), and both land in the cache.
  const { renderer, log } = stubRenderer()
  const a = make('a')
  const b = make('b')
  assert.equal(a.built(), 0, 'nothing is built before the impostor is needed')
  const before = { ...impostorStats }
  await Promise.all([requestImpostor(a.impostor, renderer), requestImpostor(b.impostor, renderer)])
  assert.equal(a.built() + b.built(), 2)
  assert.equal(a.freed() + b.freed(), 2, 'the bake materials are freed after the views are rendered')
  assert.equal(frames, 2, 'each job waits a frame')
  assert.equal(log.reads, 4, 'both atlases of both impostors are read back for the cache')
  assert.equal(log.copies.length, 0, 'a fresh bake uploads nothing')
  assert.equal(impostorStats.baked - before.baked, 2)
  assert.equal(entries.size, 2)
  assert.equal(impostorStats.pending, 0)

  // A second request resolves without baking again.
  await requestImpostor(a.impostor, renderer)
  assert.equal(a.built(), 1)

  // Next visit: same slot and key, so the atlases come from the cache in strips, without building the object.
  const next = stubRenderer()
  const c = make('a')
  frames = 0
  await requestImpostor(c.impostor, next.renderer)
  assert.equal(c.built(), 0, 'a cache hit never builds the bake object')
  assert.equal(impostorStats.cached - before.cached, 1)
  assert.equal(next.log.reads, 0)
  // 64² RGBA = 16 KB per atlas: one strip each within the default 128 KB a frame.
  assert.deepEqual(next.log.copies, [16384, 16384])
  assert.equal(frames, 1 + 2, 'one frame before the job, one after each strip')

  // A changed key (new code) misses and re-bakes into the same slot.
  const changed = createLazyImpostor({
    bounds,
    impostor: { size: 64, frames: 4 },
    build: () => ({ object: box() }),
    cache: { store: cache, name: 'a', key: 'v2' }
  })
  const baked = impostorStats.baked
  await requestImpostor(changed, stubRenderer().renderer)
  assert.equal(impostorStats.baked, baked + 1)
  assert.equal(entries.size, 2, 'one entry per slot')

  // A different backend reads its own entry: WebGL2 bakes again.
  const gl = createLazyImpostor({
    bounds,
    impostor: { size: 64, frames: 4 },
    build: () => ({ object: box() }),
    cache: { store: cache, name: 'b', key: 'v1' }
  })
  await requestImpostor(gl, stubRenderer(false).renderer)
  assert.equal(impostorStats.baked, baked + 2)
})

test('lazy impostor: the strip budget bounds the bytes uploaded each frame, and disposal stops a load', async () => {
  let frames = 0
  setNextFrame(async () => {
    frames++
  })
  const { cache } = memoryCache()
  const bounds = new Sphere(new Vector3(), 1)
  const opts = { size: 256, frames: 4 }
  await requestImpostor(
    createLazyImpostor({
      bounds,
      impostor: opts,
      build: () => ({ object: box() }),
      cache: { store: cache, name: 'x', key: 'k' }
    }),
    stubRenderer().renderer
  )
  const { renderer, log } = stubRenderer()
  const loaded = createLazyImpostor({
    bounds,
    impostor: opts,
    build: () => ({ object: box() }),
    cache: { store: cache, name: 'x', key: 'k' },
    uploadBytes: 32 * 1024
  })
  await requestImpostor(loaded, renderer)
  assert.ok(Math.max(...log.copies) <= 32 * 1024)
  assert.equal(log.copies.length, 2 * ((256 * 256 * 4) / (32 * 1024)))

  // Disposed while waiting for its turn: never built, never uploaded.
  const { renderer: r2, log: log2 } = stubRenderer()
  let built = 0
  const gone = createLazyImpostor({
    bounds,
    impostor: opts,
    build: () => {
      built++
      return { object: box() }
    }
  })
  const done = requestImpostor(gone, r2)
  gone.dispose()
  await done
  assert.equal(built, 0)
  assert.equal(log2.renders + log2.copies.length, 0)
})

test('requestAllImpostors: starts every lazy impostor not yet drawn, skips disposed ones, returns the pending count', async () => {
  setNextFrame(async () => {})
  const bounds = new Sphere(new Vector3(), 1)
  let built = 0
  const make = () =>
    createLazyImpostor({
      bounds,
      impostor: { size: 64, frames: 4 },
      build: () => {
        built++
        return { object: box() }
      }
    })
  const a = make()
  const b = make()
  make().dispose()
  const { renderer } = stubRenderer()
  assert.equal(requestAllImpostors(renderer), 2, 'the two live impostors are pending, the disposed one is not')
  await Promise.all([requestImpostor(a, renderer), requestImpostor(b, renderer)])
  assert.equal(built, 2)
  assert.equal(requestAllImpostors(renderer), 0, 'nothing left to start')
})
