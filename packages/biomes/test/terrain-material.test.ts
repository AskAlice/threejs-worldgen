import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BufferAttribute,
  BufferGeometry,
  GLSLNodeBuilder,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WGSLNodeBuilder,
  WebGPURenderer
} from 'three/webgpu'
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

test('createTerrainMaterial compiles clean WGSL and GLSL shaders and delays planetBlend to orbital footprints', () => {
  const { material } = createTerrainMaterial()
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3))
  geo.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3))
  geo.setAttribute('color', new BufferAttribute(new Float32Array([0.3, 0.5, 0.2, 0.3, 0.5, 0.2, 0.3, 0.5, 0.2]), 3))
  geo.setAttribute(
    'biomeColor',
    new BufferAttribute(new Float32Array([0.3, 0.5, 0.2, 0.3, 0.5, 0.2, 0.3, 0.5, 0.2]), 3)
  )
  geo.setAttribute('climate', new BufferAttribute(new Float32Array([1, 20, 0, 0.1, 1, 20, 0, 0.1, 1, 20, 0, 0.1]), 4))
  geo.setAttribute('morphPosition', new BufferAttribute(new Float32Array(9), 3))
  const mesh = new Mesh(geo, material)
  mesh.userData = { detailOffset: new Vector3(), farOffset: new Vector3(), level: 0, morphRange: { x: 0, y: -1 } }

  const camera = new PerspectiveCamera(52, 16 / 9, 0.1, 1e6)
  for (const forceWebGL of [false, true]) {
    const canvas = {
      width: 640,
      height: 480,
      style: {},
      addEventListener: () => {},
      removeEventListener: () => {}
    } as unknown as HTMLCanvasElement
    const renderer = new WebGPURenderer({ canvas, forceWebGL })
    renderer.hasFeature = () => true
    renderer.hasCompatibility = () => true
    renderer.getMaxAnisotropy = () => 16
    const builder = (forceWebGL
      ? new GLSLNodeBuilder(mesh, renderer)
      : new WGSLNodeBuilder(mesh, renderer)) as unknown as {
      scene: Scene
      camera: PerspectiveCamera
      vertexShader: string
      fragmentShader: string
      build(): void
    }
    builder.scene = new Scene()
    builder.camera = camera
    builder.build()
    assert.ok(builder.vertexShader.length > 0 && builder.fragmentShader.length > 0)
  }

  const src = readFileSync(new URL('../src/terrain-material.ts', import.meta.url), 'utf8')
  assert.ok(src.includes('smoothstep(120, 320, pxFootprint)'), 'planetBlend delayed to 120-320 m/px')
  assert.ok(src.includes('float(0.38)'), 'cloud shadow minimum ambient floor protects overcast terrain')
  geo.dispose()
  material.dispose()
})
