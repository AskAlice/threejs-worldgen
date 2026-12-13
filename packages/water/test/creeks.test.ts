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

test('Rivers draws ponds as still water at their level, and nothing along dry washes', () => {
  // Seed 11's creek tile (0, -1) holds a pond in a wetter climate; tile (-1, 0) of a dry one only dry washes.
  const wet = new World({ seed: 11, creeks: { enabled: true }, climate: { moistureBias: 0.35 } })
  const draw = (w: World, x: number, z: number) => {
    const camera = new PerspectiveCamera()
    camera.position.set(x, 60, z)
    camera.updateMatrixWorld()
    const rivers = new Rivers({ camera, world: w, maxDistance: 1500 })
    rivers.update(0, 20_000)
    return rivers
  }
  let rivers = draw(wet, 512, 0)
  let still = 0
  for (const child of rivers.object.children) {
    if (!child.name.startsWith('Creek tile')) continue
    const mesh = child as Mesh
    const pos = mesh.geometry.getAttribute('position') as BufferAttribute
    const flow = mesh.geometry.getAttribute('aFlow') as BufferAttribute
    for (let v = 0; v < pos.count; v++) {
      if (flow.getX(v) !== 0 || flow.getY(v) !== 0) continue
      const x = pos.getX(v) + mesh.position.x
      const z = pos.getZ(v) + mesh.position.z
      const level = wet.wetlandAt(x + (x % 16 === 0 ? 0.01 : 0), z).pond
      if (Number.isNaN(level)) continue
      still++
      assert.ok(Math.abs(pos.getY(v) + mesh.position.y - level) < 0.01, 'pond water at its level')
    }
  }
  assert.ok(still >= 8, `${still} pond vertices`)
  const w = waterAt(wet, ...pondPoint(wet))
  assert.equal(w.kind, 'pond')
  rivers.dispose()

  const arid = new World({ seed: 11, creeks: { enabled: true }, climate: { moistureBias: -0.6 } })
  rivers = draw(arid, 512, 512)
  assert.equal(rivers.stats.creeks, 0, 'no creek water in arid country')
  rivers.dispose()
})

/** A point in a pond of `w` whose ground is below the water. */
function pondPoint(w: World): [number, number] {
  const s = createSample(8)
  for (let tz = -1; tz <= 1; tz++)
    for (let tx = -1; tx <= 1; tx++) {
      const tile = creekTile(w, tx, tz)
      for (let i = 0; i < tile.pond.length; i++) {
        if (Number.isNaN(tile.pond[i])) continue
        const x = (tx * 64 + (i % 64)) * 16
        const z = (tz * 64 + Math.floor(i / 64)) * 16
        if (w.sampleAt(x, 0, z, s).elevation < tile.pond[i]) return [x, z]
      }
    }
  throw new Error('no pond')
}
