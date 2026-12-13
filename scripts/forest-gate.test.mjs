// The forest gate's GPU lock wait (common 136): a lock still busy after --lock-wait exits 75 with a message, not 1
// like a failed gate. Holds a lock file of its own ($GPU_LOCK), never the shared one, so the gate itself never starts.
// And what --record writes (common 143), on synthetic results: no GPU.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { recordViews } from './forest-gate-record.mjs'

const GATE = fileURLToPath(new URL('./forest-gate.mjs', import.meta.url))
const noFlock = spawnSync('flock', ['--version']).status !== 0

test('a GPU lock busy past --lock-wait exits 75 with a message', { skip: noFlock && 'no flock' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'forest-gate-lock-'))
  const lock = join(dir, 'gpu.lock')
  // Its own process group, so the kill below also ends the `sleep` that inherits the lock.
  const holder = spawn('flock', [lock, 'sh', '-c', 'echo held; exec sleep 30'], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore']
  })
  try {
    await new Promise((res) => holder.stdout.once('data', res))
    const { FOREST_GATE_LOCKED, ...env } = process.env
    const r = spawnSync(process.execPath, [GATE, '--lock-wait', '1'], {
      env: { ...env, GPU_LOCK: lock },
      encoding: 'utf8'
    })
    assert.equal(r.status, 75)
    assert.match(r.stderr, /forest-gate: GPU lock busy for 1 s/)
  } finally {
    process.kill(-holder.pid, 'SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  }
})

const view = (key, load, m = {}) => ({ key, load, fps: 60, mainMs: 8, uploadKB: 460, gpuMB: 780, errors: [], ...m })

test('--record skips a view measured at load >= cores, keeping its previous entry', () => {
  const prev = { 'gallery|1km|webgpu': { fps: 60, mainMs: 8, uploadKB: 785, gpuMB: 800, errors: 0 } }
  const { views, skipped } = recordViews(
    prev,
    [
      view('gallery|1km|webgpu', 57.2, { fps: 7.3, mainMs: 173.2 }),
      view('gallery|focus|webgpu', 68.5, { fps: 4, mainMs: 347.3 }),
      view('gallery|hills|webgpu', 20.9, { uploadKB: 580.5 })
    ],
    48
  )
  assert.deepEqual(views['gallery|1km|webgpu'], prev['gallery|1km|webgpu'])
  assert.equal('gallery|focus|webgpu' in views, false)
  assert.deepEqual(views['gallery|hills|webgpu'], { fps: 60, mainMs: 8, uploadKB: 580.5, gpuMB: 780, errors: 0 })
  assert.deepEqual(skipped, [
    { key: 'gallery|1km|webgpu', loads: [57.2], kept: true },
    { key: 'gallery|focus|webgpu', loads: [68.5], kept: false }
  ])
})

test('--record merges its passes: worse upload, GPU memory and main thread, better fps; spiked passes dropped', () => {
  const prev = { 'scatter|ground|webgpu': { fps: 60, mainMs: 5, uploadKB: 390, gpuMB: 460, errors: 0 } }
  const { views, skipped } = recordViews(
    prev,
    [
      view('gallery|overview|webgpu', 26.6, { fps: 58.7, mainMs: 13.3, uploadKB: 461.1, gpuMB: 781 }),
      view('gallery|overview|webgpu', 17.9, { fps: 60, mainMs: 11.1, uploadKB: 799.3, gpuMB: 738, errors: ['e'] }),
      view('gallery|overview|webgpu', 60, { fps: 4, mainMs: 300, uploadKB: 1377.8, gpuMB: 900 }),
      { key: 'gallery|hills|webgpu', error: 'page not ready in 150 s' }
    ],
    48
  )
  assert.deepEqual(views['gallery|overview|webgpu'], { fps: 60, mainMs: 13.3, uploadKB: 799.3, gpuMB: 781, errors: 1 })
  assert.deepEqual(views['scatter|ground|webgpu'], prev['scatter|ground|webgpu'])
  assert.equal('gallery|hills|webgpu' in views, false)
  assert.deepEqual(skipped, [])
})
