import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PerspectiveCamera, type BufferAttribute, type Mesh } from 'three/webgpu'
import { createSample, creekTile, World } from '../../biomes/src/index.ts'
import { Rivers, waterAt } from '../src/rivers.ts'

const world = new World({ seed: 11, creeks: { enabled: true } })

test('Rivers draws creek ribbons at the creek water surface, sitting in the carved channels', () => {
  const tile = creekTile(world, 0, 0)
  const camera = new PerspectiveCamera()
  camera.position.set(tile.px[0], 60, tile.pz[0])
  camera.updateMatrixWorld()
  const rivers = new Rivers({ camera, world, maxDistance: 200 })
  rivers.update(0, 5000)
  assert.ok(rivers.stats.creeks > 0, 'creek ribbon meshes')
  const s = createSample(8)
  let centres = 0
  let wet = 0
  for (const child of rivers.object.children) {
    if (!child.name.startsWith('Creek tile')) continue
    const mesh = child as Mesh
    const pos = mesh.geometry.getAttribute('position') as BufferAttribute
    const flow = mesh.geometry.getAttribute('aFlow') as BufferAttribute
    // Quads: (left, right) at the segment start, then at its end.
    for (let v = 0; v < pos.count; v += 2) {
      const x = (pos.getX(v) + pos.getX(v + 1)) / 2 + mesh.position.x
      const y = (pos.getY(v) + pos.getY(v + 1)) / 2 + mesh.position.y
      const z = (pos.getZ(v) + pos.getZ(v + 1)) / 2 + mesh.position.z
      const c = world.creekAt(x, z)
      if (c.distance > 0.01) continue
      centres++
      assert.ok(Math.abs(y - c.surface) < 0.01, `ribbon at the water surface: ${y} vs ${c.surface}`)
      if (world.sampleAt(x, 0, z, s, 0, 0.5).elevation < y) wet++
      assert.ok(Math.hypot(flow.getX(v), flow.getY(v)) > 0.1, 'water flows')
    }
  }
  assert.ok(centres > 50, `${centres} ribbon centres on creeks`)
  assert.ok(wet / centres > 0.95, `${wet} of ${centres} ribbon centres above the carved ground`)
  rivers.dispose()
})

test('waterAt reports creek water: level, depth and flow downstream', () => {
  const tile = creekTile(world, 0, 0)
  let checked = 0
  for (let q = 0; q < tile.count; q += 5) {
    const w = waterAt(world, tile.px[q], tile.pz[q])
    const c = world.creekAt(tile.px[q], tile.pz[q])
    if (w.kind !== 'creek') continue
    checked++
    assert.ok(Math.abs(w.level - c.surface) < 1e-9)
    assert.ok(w.depth > 0)
    assert.ok(w.flowX * c.flowX + w.flowZ * c.flowZ > 0, 'flows downstream')
  }
  assert.ok(checked > tile.count / 10, `${checked} creek points`)
})
