import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three/webgpu'
import { World } from '../src/world.ts'
import { WorldTerrain } from '../src/terrain.ts'

test('WorldTerrain keeps the drawn chunk set stable under a static camera past keepAlive', () => {
  // Split ancestors are never drawn, so `keepAlive` used to evict them; the LOD walk then lost their bounds,
  // fell back to coarse parents for a few frames (torn hills, buried props) and rebuilt them, every keepAlive.
  const world = new World({ seed: 3 })
  const camera = new PerspectiveCamera()
  camera.position.set(10, 25, 10)
  camera.updateMatrixWorld()
  const keepAlive = 4
  const terrain = new WorldTerrain({
    world,
    camera,
    resolution: 9,
    rootSize: 512,
    minChunkSize: 16,
    viewDistance: 600,
    keepAlive
  })
  const drawn = () =>
    terrain.object.children
      .filter((m) => m.visible)
      .map((m) => m.name)
      .sort()
      .join()
  for (let i = 0; i < 40 && (i === 0 || terrain.stats.queued > 0); i++) terrain.update(1e9)
  assert.equal(terrain.stats.queued, 0, 'terrain converged')
  const settled = drawn()
  const cached = terrain.stats.cached
  for (let frame = 0; frame < keepAlive * 4; frame++) {
    terrain.update(1e9)
    assert.equal(drawn(), settled, `drawn chunks changed on static frame ${frame}`)
    assert.equal(terrain.stats.cached, cached, `chunk cache churned on static frame ${frame}`)
  }
  terrain.dispose()
})
