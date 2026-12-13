// The forest gate's GPU lock wait (common 136): a lock still busy after --lock-wait exits 75 with a message, not 1
// like a failed gate. Holds a lock file of its own ($GPU_LOCK), never the shared one, so the gate itself never starts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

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
