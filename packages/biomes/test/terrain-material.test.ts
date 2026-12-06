import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { createTerrainMaterial, DEFAULT_TERRAIN_MATERIAL, type TerrainDebug } from '../src/terrain-material.ts'

test('createTerrainMaterial wires TSL nodes and supports live debug view switching', () => {
  const { material, uniforms, setDebug } = createTerrainMaterial()
  assert.ok(material instanceof MeshStandardNodeMaterial)
  assert.equal(material.name, 'WorldTerrain')
  assert.equal(material.wireframe, false)

  assert.ok(material.positionNode, 'positionNode configured for geomorph')
  assert.ok(material.colorNode, 'colorNode configured for strata, talus, and cavity AO')
  assert.ok(material.normalNode, 'normalNode configured for triplanar rock & micro relief')
  assert.ok(material.roughnessNode, 'roughnessNode configured')
  assert.ok(material.metalnessNode, 'metalnessNode configured')
  assert.ok(material.emissiveNode, 'emissiveNode configured for planet night lights')

  assert.equal(uniforms.detail.value, DEFAULT_TERRAIN_MATERIAL.detail)
  assert.equal(uniforms.bump.value, DEFAULT_TERRAIN_MATERIAL.bump)
  assert.equal(uniforms.rockSlope.value, 0.85)

  const seenNodes = new Set<unknown>()
  for (const mode of ['none', 'biomes', 'lod', 'splat'] satisfies TerrainDebug[]) {
    setDebug(mode)
    assert.ok(material.colorNode, `debug mode ${mode} provides a colorNode`)
    seenNodes.add(material.colorNode)
  }
  assert.equal(seenNodes.size, 4, 'each debug mode switches to a distinct colorNode')
  setDebug('none')
})

test('createTerrainMaterial respects input overrides', () => {
  const { material, uniforms } = createTerrainMaterial({
    debug: 'splat',
    detail: 0.4,
    detailScale: 2,
    detailDistance: 400,
    bump: 0.2,
    brightness: 1.15,
    saturation: 0.9,
    wireframe: true
  })

  assert.equal(material.wireframe, true)
  assert.equal(uniforms.detail.value, 0.4)
  assert.equal(uniforms.detailScale.value, 2)
  assert.equal(uniforms.detailDistance.value, 400)
  assert.equal(uniforms.bump.value, 0.2)
  assert.equal(uniforms.brightness.value, 1.15)
  assert.equal(uniforms.saturation.value, 0.9)
})
