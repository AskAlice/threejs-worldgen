import * as THREE from 'three/webgpu'
import {
  cameraPosition,
  clamp,
  distance,
  float,
  fwidth,
  length,
  max,
  mix,
  mx_noise_float,
  normalView,
  positionWorld,
  smoothstep,
  vec3
} from 'three/tsl'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { World, createSample } from 'threejs-biomes'
import { Grass, GrassMap } from 'threejs-grass'
import { Scatter, disposeLayers } from 'threejs-scatter'
import { Sky } from 'threejs-sky'
import { createVegetationLayers, setTreeEnvironment, type VegetationSpecies } from 'threejs-trees'
import {
  applyDamage,
  applyMaterialStatesTo,
  createMaterialStateUniforms,
  setMaterialStateUniforms
} from 'threejs-weathering'
import {
  PROP_KIND_IDS,
  PROP_KINDS,
  Props,
  ROAD_PART,
  RoadPath,
  bump,
  computeNormals,
  decorateRoads,
  planPowerLine,
  type DecorateOptions,
  type PropPlacement,
  type RoadNetworkLike
} from 'threejs-props'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { panels } from '../shared/props.panel'
import { worldGround } from '../../shared/world-ground'

// threejs-props sandbox: a gallery of every prop and variant with seed variation, a decorated town
// junction, a rural gravel road with a power line, fences and hay, and a pylon line across the fields.
// Everything sits on a threejs-biomes world under threejs-sky with roadside grass/trees and weathered ground.
// Every option is in the panel (props.panel.ts lists the few left out, and why), with share-by-URL.
const params = new URLSearchParams(location.search)
const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
const hasWebGPU = !params.has('webgl') && gpu !== undefined && (await gpu.requestAdapter()) !== null
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  forceWebGL: params.has('webgl') || !hasWebGPU
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.AgXToneMapping
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.3, 12000)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true

// A flat, dry stretch of coastal grassland on seed 7.
const world = new World({ seed: 7 })
const C: [number, number] = [-3000, 2000]
const H = (x: number, z: number) => world.height(x, z)

const sky = await Sky.create({
  renderer,
  scene,
  camera,
  world,
  clock: { date: '2026-07-20T15:30:00Z', paused: true },
  observer: { latitude: 44, longitude: 0 },
  clouds: { enabled: true, coverage: 0.35 },
  lighting: {
    shadows: true,
    lightDistance: 220,
    environmentIntensity: 0.4,
    fogDensity: 0.00065,
    autoExposure: false
  }
})
Object.assign(sky.sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 600 })
sky.sun.shadow.camera.updateProjectionMatrix()
sky.follow(controls.target)

// Terrain and water around everything: biome vertex colours + procedural soil/grass/pebble micro-texture & bump,
// weathered in sync with props and roads via threejs-weathering.
const ground = worldGround(world, [C[0] + 100, C[1] + 80], 3600, 256)
const terrainStates = createMaterialStateUniforms()
const terrainMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.94 })
const wp = positionWorld
const pPatch = mx_noise_float(wp.mul(0.08))
const pMid = mx_noise_float(wp.mul(0.55))
const pSoil = mx_noise_float(wp.mul(3.6))
const pPebble = mx_noise_float(wp.mul(16.0))
const pxFoot = max(length(fwidth(wp)), 1e-5)
const nearFade = smoothstep(200, 25, distance(wp, cameraPosition))
const microFade = smoothstep(0.16, 0.02, pxFoot)
const pebbleMask = smoothstep(0.32, 0.65, pPebble).mul(microFade)
const soilTint = mix(
  vec3(0.84, 0.88, 0.8),
  vec3(1.14, 1.08, 0.96),
  pPatch.mul(0.35).add(pMid.mul(0.3)).add(0.5).clamp(0, 1)
)
terrainMat.colorNode = soilTint
  .mul(float(1).add(pSoil.mul(0.14).mul(nearFade)))
  .mul(mix(float(1), vec3(0.85, 0.83, 0.8), pebbleMask.mul(0.45)))
terrainMat.roughnessNode = clamp(float(0.95).sub(pSoil.mul(0.05)).sub(pebbleMask.mul(0.08)), 0.72, 1)
terrainMat.normalNode = bump(
  normalView,
  pMid.mul(0.024).add(pSoil.mul(0.014).mul(nearFade)).add(pPebble.mul(0.0045).mul(microFade))
)
applyMaterialStatesTo(terrainMat, terrainStates, { streaks: false, puddles: true })
const terrain = new THREE.Mesh(ground.terrain, terrainMat)
const water = new THREE.Mesh(
  ground.water,
  new THREE.MeshStandardNodeMaterial({
    color: '#3a6f8f',
    roughness: 0.08,
    metalness: 0.1,
    transparent: true,
    opacity: 0.85
  })
)
terrain.receiveShadow = true
scene.add(terrain, water)

// 1. Gallery: every kind (rows) × variants × three seeds (columns), north of the town.
const gallery: PropPlacement[] = []
const G: [number, number] = [C[0] - 130, C[1] - 260]
PROP_KIND_IDS.forEach((kind, row) => {
  if (kind === 'pylon' || kind === 'power-pole') return
  const step = kind === 'bus-stop' ? 6 : kind === 'fence' ? 3.5 : 3
  let col = 0
  for (const variant of PROP_KINDS[kind].variants)
    for (let seed = 1; seed <= 3; seed++, col++) {
      const x = G[0] + col * step,
        z = G[1] + row * 7
      gallery.push({ kind, variant, seed: seed * 7919 + row, x, y: H(x, z), z, yaw: 0, length: 3 })
    }
})
// Power poles (both variants) and two pylons, each strung as a short line.
for (const [i, variant] of ['wood', 'concrete'].entries())
  for (let k = 0; k < 3; k++) {
    const x = G[0] + 70 + i * 8,
      z = G[1] + k * 30
    gallery.push({ kind: 'power-pole', variant, seed: k + i * 10, x, y: H(x, z), z, yaw: 0, line: 900 + i })
  }
for (let k = 0; k < 2; k++) {
  const x = G[0] + 100,
    z = G[1] + k * 90
  gallery.push({ kind: 'pylon', seed: k, x, y: H(x, z), z, yaw: 0, line: 902 })
}

// 2. A town junction: primary avenue (x) × minor street (z), plus a gravel road leaving east.
const R = 140
const avenue = { width: 10, sidewalk: 3 },
  street = { width: 7, sidewalk: 2 }
const rural: [number, number][] = [
  [C[0] + R, C[1]],
  [C[0] + 230, C[1] + 25],
  [C[0] + 330, C[1] + 10],
  [C[0] + 440, C[1] + 60],
  [C[0] + 560, C[1] + 40]
]
const net: RoadNetworkLike = {
  nodes: [
    { x: C[0], z: C[1] },
    { x: C[0] - R, z: C[1] },
    { x: C[0] + R, z: C[1] },
    { x: C[0], z: C[1] - R },
    { x: C[0], z: C[1] + R },
    ...rural.slice(1).map(([x, z]) => ({ x, z }))
  ],
  edges: [
    { a: 0, b: 1, type: 'primary', ...avenue, surface: 'asphalt' },
    { a: 0, b: 2, type: 'primary', ...avenue, surface: 'asphalt' },
    { a: 0, b: 3, type: 'minor', ...street, surface: 'asphalt' },
    { a: 0, b: 4, type: 'minor', ...street, surface: 'asphalt' },
    ...rural.slice(1).map((_, i) => ({
      a: i === 0 ? 2 : 4 + i,
      b: 5 + i,
      type: 'minor' as const,
      width: 5,
      sidewalk: 0,
      surface: 'gravel'
    }))
  ]
}
// Mailboxes go to lot frontages along the gravel road.
const lots = [
  [200, 30],
  [300, -25],
  [380, 52],
  [470, 75],
  [520, 20]
].map(([dx, dz]) => ({
  district: 'farmland',
  building: 0,
  frontage: { x: C[0] + dx, z: C[1] + dz, nx: 0, nz: 1, edge: -1 }
}))
// 3. A high-voltage line between two (imagined) settlements north of the town.
const pylons = planPowerLine(
  [
    [C[0] - 500, C[1] + 330],
    [C[0] + 550, C[1] + 420]
  ],
  world,
  { seed: 3, spacing: 260 }
)

const spec = panels['threejs-props']
const decorate = structuredClone(spec.decorateRoads.target) as DecorateOptions
const ruralWell: PropPlacement = {
  kind: 'well',
  variant: 'stone',
  seed: 42,
  x: C[0] + 323,
  y: H(C[0] + 323, C[1] + 22.5),
  z: C[1] + 22.5,
  yaw: 0.45
}
const placementsFor = () => [...gallery, ruralWell, ...decorateRoads(net, world, decorate, { lots }), ...pylons]

const props = await Props.create({ scene, placements: placementsFor() })

// Road ribbons: the junction square (no road paint), the four arms with sidewalks & crosswalks,
// the gravel road, and the dirt lane joined via a flared bell-mouth T-junction apron.
const jx = street.width / 2 + street.sidewalk,
  jz = avenue.width / 2 + avenue.sidewalk
const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
// Shared level pad under the 4-way junction blended smoothly back into terrain so arms never separate at the square edge.
let juncGround = -Infinity
for (let ix = -2; ix <= 2; ix++) {
  for (let iz = -2; iz <= 2; iz++) {
    juncGround = Math.max(juncGround, H(C[0] + (ix / 2) * (jx + 1), C[1] + (iz / 2) * (jz + 1)))
  }
}
const urbanH = (x: number, z: number) => {
  const ex = Math.max(0, Math.abs(x - C[0]) - (jx + 1))
  const ez = Math.max(0, Math.abs(z - C[1]) - (jz + 1))
  const t = smooth01(0, 7, Math.hypot(ex, ez))
  return Math.max(H(x, z), juncGround * (1 - t) + H(x, z) * t)
}
const dirtP0: [number, number] = [C[0] + 330, C[1] + 10]
const dirtP1: [number, number] = [C[0] + 345, C[1] - 60]
const dirtLen01 = Math.hypot(dirtP1[0] - dirtP0[0], dirtP1[1] - dirtP0[1])
const dirtUx = (dirtP1[0] - dirtP0[0]) / dirtLen01,
  dirtUz = (dirtP1[1] - dirtP0[1]) / dirtLen01
const dirtLx = -dirtUz,
  dirtLz = dirtUx
const dirtApronEnd = 7.5
const dirtStart: [number, number] = [dirtP0[0] + dirtUx * dirtApronEnd, dirtP0[1] + dirtUz * dirtApronEnd]
const roads = [
  new RoadPath({
    scene,
    height: urbanH,
    offset: 0.059,
    part: float(ROAD_PART.junction),
    points: [
      [C[0] - (jx + 0.08), C[1]],
      [C[0] + (jx + 0.08), C[1]]
    ],
    width: (jz + 0.08) * 2,
    verge: 0,
    surface: { centreLine: 'none', edgeLines: false, laneLines: false }
  }),
  new RoadPath({
    scene,
    height: urbanH,
    points: [
      [C[0] - jx, C[1]],
      [C[0] - R, C[1]]
    ],
    ...avenue,
    surface: { lanes: 2, centreLine: 'double', crosswalk: true, stopBar: true }
  }),
  new RoadPath({
    scene,
    height: urbanH,
    points: [
      [C[0] + jx, C[1]],
      [C[0] + R, C[1]]
    ],
    ...avenue,
    surface: { lanes: 2, centreLine: 'double', crosswalk: true, stopBar: true }
  }),
  new RoadPath({
    scene,
    height: urbanH,
    points: [
      [C[0], C[1] - jz],
      [C[0], C[1] - R]
    ],
    ...street,
    surface: { centreLine: 'dashed', crosswalk: true, stopBar: true }
  }),
  new RoadPath({
    scene,
    height: urbanH,
    points: [
      [C[0], C[1] + jz],
      [C[0], C[1] + R]
    ],
    ...street,
    surface: { centreLine: 'dashed', wear: 0.8, cracks: 0.7, crosswalk: true, stopBar: true }
  }),
  new RoadPath({
    scene,
    height: H,
    points: rural,
    width: 5,
    surface: { surface: 'gravel', centreLine: 'none', edgeLines: false }
  }),
  new RoadPath({
    scene,
    height: H,
    points: [dirtStart, dirtP1, [C[0] + 330, C[1] - 160]],
    width: 3.2,
    surface: { surface: 'dirt', width: 3.2, centreLine: 'none', edgeLines: false }
  })
]
const asphalt = roads[1].surface,
  dirt = roads[6].surface

// Flared bell-mouth apron joining the dirt lane smoothly into the gravel road shoulder without Z-fighting.
{
  const gPos = roads[5].object.geometry.attributes.position
  const gPart = roads[5].object.geometry.attributes.roadPart
  const gUv = roads[5].object.geometry.attributes.uv
  const nearestGravel = (qx: number, qz: number) => {
    let bestY = H(qx, qz) + 0.06,
      bestD = Infinity
    for (let i = 0; i < gPos.count; i++) {
      if (gPart.getX(i) !== 0 || Math.abs(gUv.getX(i)) > 2.51) continue
      const d = Math.hypot(gPos.getX(i) - qx, gPos.getZ(i) - qz)
      if (d < bestD) {
        bestD = d
        bestY = gPos.getY(i)
      }
    }
    return bestY
  }
  const gravelDist = (qx: number, qz: number) => {
    let minD = Infinity
    for (let i = 1; i < rural.length; i++) {
      const [ax, az] = rural[i - 1],
        [bx, bz] = rural[i]
      const dx = bx - ax,
        dz = bz - az,
        l2 = dx * dx + dz * dz || 1
      const t = Math.max(0, Math.min(1, ((qx - ax) * dx + (qz - az) * dz) / l2))
      minD = Math.min(minD, Math.hypot(ax + dx * t - qx, az + dz * t - qz))
    }
    return minD
  }
  const dPos = roads[6].object.geometry.attributes.position
  const dUv = roads[6].object.geometry.attributes.uv
  let ySum = 0,
    yCnt = 0
  for (let i = 0; i < dPos.count; i++) {
    if (Math.abs(dUv.getY(i)) < 1e-4 && Math.abs(dUv.getX(i)) <= 1.61) {
      ySum += dPos.getY(i)
      yCnt++
    }
  }
  const yDirtStart = yCnt ? ySum / yCnt : H(dirtStart[0], dirtStart[1]) + 0.06
  const stations = 14,
    d0 = 1.4,
    vergeW = 1.1
  const pos: number[] = [],
    uvs: number[] = [],
    parts: number[] = [],
    idx: number[] = []
  const rows: { x: number; z: number; y: number; hw: number; s: number }[] = []
  for (let k = 0; k <= stations; k++) {
    const t = k / stations
    const s = d0 + t * (dirtApronEnd - d0)
    const cx = dirtP0[0] + dirtUx * s,
      cz = dirtP0[1] + dirtUz * s
    const hw = 1.6 + 3.0 * (1 - t) * (1 - t)
    const yG = nearestGravel(cx, cz)
    let y: number
    if (s <= 2.6) {
      y = yG - 0.004 - 0.004 * ((2.6 - s) / (2.6 - d0))
    } else {
      const u = (s - 2.6) / (dirtApronEnd - 2.6)
      const sm = u * u * (3 - 2 * u)
      y = yG + 0.003 + (yDirtStart - (yG + 0.003)) * sm
      if (k < stations) y = Math.max(y, H(cx, cz) + 0.04)
    }
    if (k === stations) y = yDirtStart
    rows.push({ x: cx, z: cz, y, hw, s })
  }
  const apronYAt = (r: (typeof rows)[number], lat: number) => {
    const wx = r.x + dirtLx * lat,
      wz = r.z + dirtLz * lat
    if (r.s > 3.6) return r.y
    const dg = gravelDist(wx, wz)
    const blend = smooth01(2.25, 2.85, dg)
    const yg = nearestGravel(wx, wz)
    return yg - 0.004 + (r.y - (yg - 0.004)) * blend
  }
  const addStrip = (fn: (r: (typeof rows)[number]) => [number, number, number][]) => {
    const base = pos.length / 3
    for (const r of rows) {
      for (const [lat, y, part] of fn(r)) {
        pos.push(r.x + dirtLx * lat, y, r.z + dirtLz * lat)
        uvs.push(lat, r.s - dirtApronEnd)
        parts.push(part)
      }
    }
    for (let i = 0; i < rows.length - 1; i++) {
      const a = base + i * 2,
        b = a + 1,
        c = a + 2,
        d = a + 3
      const e1x = pos[b * 3] - pos[a * 3],
        e1z = pos[b * 3 + 2] - pos[a * 3 + 2]
      const e2x = pos[c * 3] - pos[a * 3],
        e2z = pos[c * 3 + 2] - pos[a * 3 + 2]
      if (e1z * e2x - e1x * e2z >= 0) idx.push(a, b, c, b, d, c)
      else idx.push(a, c, b, b, c, d)
    }
  }
  addStrip((r) => [
    [-r.hw, apronYAt(r, -r.hw), 0],
    [r.hw, apronYAt(r, r.hw), 0]
  ])
  addStrip((r) => {
    const rx = r.x + dirtLx * (r.hw + vergeW),
      rz = r.z + dirtLz * (r.hw + vergeW)
    return [
      [r.hw, apronYAt(r, r.hw), 0],
      [r.hw + vergeW, H(rx, rz) - 0.15, 0]
    ]
  })
  addStrip((r) => {
    const lx = r.x - dirtLx * (r.hw + vergeW),
      lz = r.z - dirtLz * (r.hw + vergeW)
    return [
      [-(r.hw + vergeW), H(lx, lz) - 0.15, 0],
      [-r.hw, apronYAt(r, -r.hw), 0]
    ]
  })
  const position = new Float32Array(pos),
    index = new Uint32Array(idx)
  const apronGeo = new THREE.BufferGeometry()
  apronGeo.setIndex(new THREE.BufferAttribute(index, 1))
  apronGeo.setAttribute('position', new THREE.BufferAttribute(position, 3))
  apronGeo.setAttribute('normal', new THREE.BufferAttribute(computeNormals(position, index), 3))
  apronGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2))
  apronGeo.setAttribute('roadPart', new THREE.BufferAttribute(new Float32Array(parts), 1))
  apronGeo.computeBoundingSphere()
  const apron = new THREE.Mesh(apronGeo, dirt.material)
  apron.name = 'DirtJunctionApron'
  apron.receiveShadow = true
  scene.add(apron)
}

// Road clearance helper used by grass and roadside tree scattering.
const roadSegments: { ax: number; az: number; bx: number; bz: number; hw: number; urban: boolean }[] = [
  { ax: C[0] - R, az: C[1], bx: C[0] + R, bz: C[1], hw: jz + 0.4, urban: true },
  { ax: C[0], az: C[1] - R, bx: C[0], bz: C[1] + R, hw: jx + 0.4, urban: true },
  ...rural.slice(1).map((b, i) => ({
    ax: rural[i][0],
    az: rural[i][1],
    bx: b[0],
    bz: b[1],
    hw: 3.3,
    urban: false
  })),
  { ax: dirtP0[0], az: dirtP0[1], bx: dirtP1[0], bz: dirtP1[1], hw: 2.5, urban: false },
  { ax: dirtP1[0], az: dirtP1[1], bx: C[0] + 330, bz: C[1] - 160, hw: 2.5, urban: false }
]
const roadClearance = (x: number, z: number) => {
  let minD = Infinity
  let isUrban = false
  for (const s of roadSegments) {
    const dx = s.bx - s.ax,
      dz = s.bz - s.az
    const l2 = dx * dx + dz * dz || 1
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2))
    const d = Math.hypot(s.ax + dx * t - x, s.az + dz * t - z) - s.hw
    if (d < minD) {
      minD = d
      isUrban = s.urban
    }
  }
  const dApron = Math.hypot(x - dirtP0[0], z - dirtP0[1]) - 5.2
  if (z < dirtP0[1] + 1 && dApron < minD) {
    minD = dApron
    isUrban = false
  }
  return { distFromEdge: minD, isUrban }
}
const inGallery = (x: number, z: number) => x >= G[0] - 6 && x <= G[0] + 110 && z >= G[1] - 6 && z <= G[1] + 106

// Roadside verge & meadow grass (GrassMap excludes carriageways, sidewalks, and water).
const mapCenter: [number, number] = [C[0] + 30, C[1] + 60]
const mapSize = 1100
const grassMap = new GrassMap({ center: mapCenter, size: mapSize, resolution: 1024, coverage: 0, height: 1 })
{
  const gridN = 128
  const dryGrid = new Uint8Array(gridN * gridN)
  const sTmp = createSample()
  for (let j = 0; j < gridN; j++) {
    const z = grassMap.minZ + ((j + 0.5) / gridN) * mapSize
    for (let i = 0; i < gridN; i++) {
      const x = grassMap.minX + ((i + 0.5) / gridN) * mapSize
      world.sample(x, z, sTmp)
      dryGrid[j * gridN + i] = sTmp.waterLevel > sTmp.elevation - 0.15 ? 0 : 1
    }
  }
  const res = grassMap.resolution
  for (let j = 0; j < res; j++) {
    const z = grassMap.minZ + ((j + 0.5) / res) * mapSize
    const gj = Math.min(gridN - 1, Math.floor((j / res) * gridN))
    for (let i = 0; i < res; i++) {
      const x = grassMap.minX + ((i + 0.5) / res) * mapSize
      const gi = Math.min(gridN - 1, Math.floor((i / res) * gridN))
      const k = (j * res + i) * 4
      if (!dryGrid[gj * gridN + gi]) {
        grassMap.data[k] = 0
        grassMap.data[k + 1] = 128
        grassMap.data[k + 3] = 255
        continue
      }
      const { distFromEdge, isUrban } = roadClearance(x, z)
      let cov = 0
      let h = 1.0
      if (distFromEdge >= 0.25) {
        const patch = 0.5 + 0.3 * Math.sin(x * 0.047 + z * 0.031) * Math.cos(x * 0.023 - z * 0.041)
        if (distFromEdge < 6.5) {
          const verge = Math.min(1, (distFromEdge - 0.25) / 1.2)
          cov = verge * (isUrban ? 0.8 : 0.95) * (0.75 + 0.25 * patch)
          h = isUrban ? 0.72 : 1.1
        } else if (inGallery(x, z)) {
          cov = 0.42
          h = 0.42
        } else {
          cov = 0.4 + 0.45 * patch
          h = 0.75 + 0.35 * patch
        }
      }
      grassMap.data[k] = Math.round(Math.max(0, Math.min(1, cov)) * 255)
      grassMap.data[k + 1] = Math.round(Math.max(0, Math.min(1, h / 2)) * 255)
      grassMap.data[k + 2] = 0
      grassMap.data[k + 3] = 255
    }
  }
  grassMap.texture.needsUpdate = true
}

const grass = await Grass.create({
  camera,
  scene,
  renderer,
  terrain: H,
  grassMap,
  maxDistance: 95,
  lods: [
    { distance: 8, density: 0.9, segments: 4 },
    { distance: 24, density: 0.25, segments: 3 },
    { distance: 55, density: 0.06, segments: 2 },
    { distance: 95, density: 0.02, segments: 1 }
  ],
  preset: 'tallFescue',
  baseColor: '#2c3d16',
  tipColor: '#7e993f',
  bladeHeight: 0.38,
  patchiness: 0.2,
  castShadow: false,
  receiveShadow: true,
  sun: sky.sun
})
const baseGrassColor = new THREE.Color(grass.settings.baseColor)
const tipGrassColor = new THREE.Color(grass.settings.tipColor)
const baseGrassHeight = grass.settings.bladeHeight

// Roadside & countryside trees/shrubs via threejs-trees + threejs-scatter.
let propCellMap = new Map<number, number[]>()
const cellKey = (i: number, j: number) => ((i + 32768) & 0xffff) | (((j + 32768) & 0xffff) << 16)
const rebuildPropCells = () => {
  propCellMap = new Map()
  for (const p of props.options.placements) {
    const k = cellKey(Math.floor(p.x / 6), Math.floor(p.z / 6))
    let list = propCellMap.get(k)
    if (!list) propCellMap.set(k, (list = []))
    list.push(p.x, p.z)
  }
}
rebuildPropCells()
const nearProp = (x: number, z: number, minD: number) => {
  const ci = Math.floor(x / 6),
    cj = Math.floor(z / 6)
  for (let i = ci - 1; i <= ci + 1; i++) {
    for (let j = cj - 1; j <= cj + 1; j++) {
      const list = propCellMap.get(cellKey(i, j))
      if (!list) continue
      for (let m = 0; m < list.length; m += 2) {
        if (Math.hypot(list[m] - x, list[m + 1] - z) < minD) return true
      }
    }
  }
  return false
}
const treeSample = createSample(8)
const vegSpecies: VegetationSpecies[] = [
  { name: 'oak', density: 0.28, group: 'canopy', cluster: { scale: 90, threshold: 0.42, strength: 0.85 } },
  { name: 'birch', density: 0.22, group: 'canopy', cluster: { scale: 80, threshold: 0.45, strength: 0.8 } },
  { name: 'shrub', density: 0.45, cluster: { scale: 35, threshold: 0.4, strength: 0.7 } },
  { name: 'fern', density: 0.55, cluster: { scale: 25, threshold: 0.42, strength: 0.7 } }
]
const heroCorridors: [number, number, number, number, number][] = [
  [C[0] + 18, C[1] + 22, C[0] + 2, C[1] - 2, 9],
  [C[0] + 300, C[1] + 34, C[0] + 328, C[1] + 9, 13],
  [C[0] + 314, C[1] + 21, C[0] + 334, C[1] + 5, 11],
  [G[0] + 13, G[1] + 101, G[0] + 8, G[1] + 85, 10],
  [C[0] - 10, C[1] + 320, C[0] + 25, C[1] + 375, 10]
]
const distToSeg = (px: number, pz: number, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax,
    dz = bz - az
  const l2 = dx * dx + dz * dz || 1
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2))
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}
const vegDensity = (name: string, x: number, z: number) => {
  if (Math.abs(x - (C[0] + 100)) > 1500 || Math.abs(z - (C[1] + 80)) > 1500) return 0
  if (inGallery(x, z)) return 0
  for (const [ax, az, bx, bz, r] of heroCorridors) if (distToSeg(x, z, ax, az, bx, bz) < r) return 0
  world.sample(x, z, treeSample)
  if (treeSample.waterLevel > treeSample.elevation - 0.3) return 0
  const { distFromEdge } = roadClearance(x, z)
  const isTree = name === 'oak' || name === 'birch'
  if (distFromEdge < (isTree ? 4.5 : 2.0)) return 0
  if (nearProp(x, z, isTree ? 3.5 : 1.8)) return 0
  // Concentrate trees & shrubs along roadside verges while keeping meadows scattered.
  if (isTree) return distFromEdge < 26 ? 0.9 : 0.28
  return distFromEdge < 10 ? 0.95 : 0.25
}
const vegLayers = await createVegetationLayers({
  species: vegSpecies,
  variants: 1,
  seed: 7,
  simplifiedDetail: 0.35,
  castShadow: true,
  renderer: params.has('noimpostors') ? null : renderer,
  impostor: { size: 1024 },
  lodDistances: [90, 200, 420],
  density: vegDensity
})
const scatter = Scatter.create({ camera, scene, terrain: H, layers: vegLayers, seed: 7, maxDistance: 420 })
addEventListener('beforeunload', () => {
  scatter.dispose()
  disposeLayers(vegLayers)
})

// Night streetlamp illumination: view-prioritized physical PointLights across nearby streetlights for real PBR lighting without ground-plane slicing.
interface LampPool {
  propIdx: number
  px: number
  py: number
  pz: number
  bulbY: number
  intensity: number
}
const POOL_LIGHTS = 14
const pointLights = Array.from({ length: POOL_LIGHTS }, () => {
  const l = new THREE.PointLight('#ffbd66', 0, 48, 2)
  l.castShadow = false
  l.visible = false
  scene.add(l)
  return l
})

let lampPools: LampPool[] = []
const rebuildLampPools = () => {
  lampPools = []
  props.options.placements.forEach((p, idx) => {
    if (p.kind !== 'street-light') return
    const isPost = p.variant === 'post'
    const reach = isPost ? 0 : 2.15
    const fx = Math.sin(p.yaw),
      fz = Math.cos(p.yaw)
    const px = p.x + fx * reach,
      pz = p.z + fz * reach
    lampPools.push({
      propIdx: idx,
      px,
      py: p.y,
      pz,
      bulbY: p.y + (isPost ? 3.9 : 8.1),
      intensity: isPost ? 65 : 195
    })
  })
}
rebuildLampPools()

let lastStatesVer = -1
let lastPoolX = Infinity,
  lastPoolZ = Infinity
const updateLightPools = (force = false) => {
  const ver = props.states.attribute.version
  const tx = controls.target.x,
    tz = controls.target.z
  if (!force && ver === lastStatesVer && Math.hypot(tx - lastPoolX, tz - lastPoolZ) < 1) return
  lastStatesVer = ver
  lastPoolX = tx
  lastPoolZ = tz
  const n = weather.night
  const wetGain = 1 + weather.wetness * 0.25
  const cx = camera.position.x,
    cz = camera.position.z
  const vdx = tx - cx,
    vdz = tz - cz,
    vlen = Math.hypot(vdx, vdz) || 1
  const fwdX = vdx / vlen,
    fwdZ = vdz / vlen
  const st = props.states.array
  const active: { idx: number; score: number; level: number }[] = []
  if (n > 0.005) {
    for (let i = 0; i < lampPools.length; i++) {
      const lp = lampPools[i]
      const dmg = Math.max(st[lp.propIdx * 4 + 3] ?? 0, weather.damage)
      const brn = Math.max(st[lp.propIdx * 4 + 2] ?? 0, weather.burn)
      const alive = (1 - smooth01(0.55, 0.75, dmg)) * (1 - smooth01(0.4, 0.7, brn))
      const level = n * alive
      if (level > 0.01) {
        const dx = lp.px - tx,
          dz = lp.pz - tz
        const cdx = lp.px - cx,
          cdz = lp.pz - cz,
          cd = Math.hypot(cdx, cdz) || 1
        const dot = (cdx * fwdX + cdz * fwdZ) / cd
        active.push({ idx: i, score: (dx * dx + dz * dz) * (dot < -0.15 ? 3.5 : 1), level })
      }
    }
    active.sort((a, b) => a.score - b.score)
  }
  for (let i = 0; i < POOL_LIGHTS; i++) {
    const pl = pointLights[i]
    const hit = active[i]
    if (hit) {
      const lp = lampPools[hit.idx]
      pl.position.set(lp.px, lp.bulbY, lp.pz)
      pl.intensity = lp.intensity * hit.level * wetGain
      pl.visible = true
    } else {
      pl.intensity = 0
      pl.visible = false
    }
  }
}

Object.assign(window, { world, props, roads, scene, camera, sky, grass, scatter }) // for the console

// Weather and time: global floors for every prop, road, terrain, grass, tree and night lamp pool.
const weather = { wetness: 0, snow: 0, burn: 0, damage: 0, night: 0 }
const tmpBase = new THREE.Color(),
  tmpTip = new THREE.Color(),
  charColor = new THREE.Color('#1b1612'),
  snowGrassColor = new THREE.Color('#e2e9f2')
const applyWeather = () => {
  const states = { wetness: weather.wetness, snow: weather.snow, burn: weather.burn, damage: weather.damage }
  props.set({ states, night: weather.night })
  for (const r of roads) r.surface.set({ states })
  setMaterialStateUniforms(terrainStates, states)
  const n = weather.night
  sky.setTimeOfDay(n <= 0 ? 15.5 : 18.6 + n * 2.8)
  sky.update(0)
  setTreeEnvironment({ sun: sky.sun, ...states })
  tmpBase.copy(baseGrassColor)
  tmpTip.copy(tipGrassColor)
  if (states.wetness > 0) {
    tmpBase.multiplyScalar(1 - 0.35 * states.wetness)
    tmpTip.multiplyScalar(1 - 0.35 * states.wetness)
  }
  if (states.burn > 0) {
    tmpBase.lerp(charColor, states.burn * 0.9)
    tmpTip.lerp(charColor, states.burn * 0.9)
  }
  if (states.snow > 0) {
    const sAmt = Math.min(1, states.snow * 1.1)
    tmpBase.lerp(snowGrassColor, sAmt)
    tmpTip.lerp(snowGrassColor, sAmt)
  }
  grass.set({
    baseColor: `#${tmpBase.getHexString()}`,
    tipColor: `#${tmpTip.getHexString()}`,
    bladeHeight: baseGrassHeight * (1 - states.snow * 0.55)
  })
  updateLightPools(true)
}
const damage = { instances: () => props.states, positions: () => props.positions }
Object.assign(window, { weather, applyWeather })

const gui = createPanel([
  {
    name: 'threejs-props',
    classes: [
      classOf('Props', props, { ...props.options, placements: undefined }, specOptions(spec.Props)),
      classOf(
        'RoadSurface (avenue)',
        {
          set: (i: object) => {
            for (const r of roads.slice(0, 5)) r.surface.set(i)
          }
        },
        asphalt.options,
        specOptions(spec['RoadSurface (avenue)'])
      ),
      classOf('RoadSurface (dirt lane)', dirt, dirt.options, specOptions(spec['RoadSurface (dirt lane)'])),
      // The panel edits this object in place; re-plan every placement from it.
      {
        name: 'decorateRoads',
        target: decorate as Record<string, any>,
        onChange: () => {
          props.set({ placements: placementsFor() })
          rebuildPropCells()
          rebuildLampPools()
          updateLightPools(true)
        },
        ...specOptions(spec.decorateRoads)
      }
    ]
  }
])
const sandbox = gui.addFolder('weather')
for (const k of ['wetness', 'snow', 'burn', 'damage', 'night'] as const)
  sandbox.add(weather, k, 0, 1, 0.01).onChange(applyWeather)
sandbox.add(
  {
    'storm hits the rural road': () =>
      applyDamage({ instances: damage.instances(), positions: damage.positions() }, C[0] + 330, C[1] + 10, 90, 0.9)
  },
  'storm hits the rural road'
)
sandbox.add(
  {
    'fire at the junction': () =>
      applyDamage({ instances: damage.instances(), positions: damage.positions() }, C[0] + 20, C[1] - 20, 35, 1, 'burn')
  },
  'fire at the junction'
)
sandbox.add(
  {
    'flood the gallery': () =>
      applyDamage(
        { instances: damage.instances(), positions: damage.positions() },
        G[0] + 30,
        G[1] + 40,
        60,
        1,
        'wetness'
      )
  },
  'flood the gallery'
)
sandbox.add(
  { 'clear per-prop states': () => props.states.setAll({ wetness: 0, snow: 0, burn: 0, damage: 0 }) },
  'clear per-prop states'
)
sandbox.open()

// Camera spots (~2.5× closer hero framing).
const spots: Record<string, [number[], number[]]> = {
  street: [
    [C[0] + 18, H(C[0], C[1]) + 9.5, C[1] + 22],
    [C[0] + 2, H(C[0], C[1]) + 2.2, C[1] - 2]
  ],
  gallery: [
    [G[0] + 13, H(G[0] + 13, G[1] + 101) + 4.2, G[1] + 101],
    [G[0] + 8, H(G[0] + 8, G[1] + 85) + 1.4, G[1] + 85]
  ],
  rural: [
    [C[0] + 300, H(C[0] + 300, C[1] + 34) + 8.5, C[1] + 34],
    [C[0] + 328, H(C[0] + 328, C[1] + 9) + 1.8, C[1] + 9]
  ],
  pylons: [
    [C[0] - 10, H(C[0] - 10, C[1] + 320) + 22, C[1] + 320],
    [C[0] + 25, H(C[0] + 25, C[1] + 375) + 15, C[1] + 375]
  ]
}
const go = (name: string) => {
  const [p, t] = spots[name]
  camera.position.set(p[0], p[1], p[2])
  controls.target.set(t[0], t[1], t[2])
  controls.update()
  sky.update(0)
  setTreeEnvironment({ sun: sky.sun })
  updateLightPools(true)
}
document.querySelectorAll<HTMLElement>('[data-go]').forEach((a) => {
  a.onclick = () => go(a.dataset.go!)
})
applyWeather()
go('street')

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

const hud = document.getElementById('hud')!
let frames = 0,
  last = performance.now()
renderer.setAnimationLoop(() => {
  controls.update()
  sky.update()
  setTreeEnvironment({ sun: sky.sun })
  scatter.update()
  updateLightPools()
  renderer.render(scene, camera)
  frames++
  const now = performance.now()
  if (now - last > 500) {
    const counts = new Map<string, number>()
    for (const p of props.options.placements) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1)
    let instances = 0
    for (const m of props.meshes.values()) instances += m.count
    hud.textContent = `${((frames * 1000) / (now - last)).toFixed(0)} fps · ${props.count} props · ${props.meshes.size} instanced meshes · ${instances} instances
${[...counts].map(([k, n]) => `${k} ${n}`).join(' · ')}
gallery rows (north → south): ${PROP_KIND_IDS.filter((k) => k !== 'pylon' && k !== 'power-pole').join(', ')}`
    frames = 0
    last = now
  }
})
