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
  mx_fractal_noise_float,
  mx_noise_float,
  normalView,
  positionWorld,
  smoothstep,
  vec3
} from 'three/tsl'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { World, WorldTerrain, createSample } from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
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
import {
  createGlobeWorld,
  DEMO_GLOBE_ATMOSPHERE,
  DEMO_GLOBE_CLOUDS,
  DEMO_GLOBE_PLANET_CENTER,
  setGlobeSkySun,
  syncGlobeTerrain,
  updateGlobeClipPlanes
} from '../../shared/globe'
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
  alpha: false,
  forceWebGL: params.has('webgl') || !hasWebGPU
})
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.AgXToneMapping
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.3, 350_000)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.maxDistance = 350_000

// Countryside hills + lush meadow world wrapper over seed 7 on a spherical globe (flat pockets at urban junction, gallery, and close rural foreground).
const world = createGlobeWorld({ seed: 7 })
const worldOrigin = world.frame.origin
const C: [number, number] = [-3000, 2000]
const G: [number, number] = [C[0] - 130, C[1] - 260]
const inGallery = (x: number, z: number) => x >= G[0] - 6 && x <= G[0] + 110 && z >= G[1] - 6 && z <= G[1] + 106
const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const R = 140
const avenue = { width: 10, sidewalk: 3 },
  street = { width: 7, sidewalk: 2 }
const jx = street.width / 2 + street.sidewalk,
  jz = avenue.width / 2 + avenue.sidewalk
const smoothCurve = (pts: [number, number][], segs = 4): [number, number][] => {
  const out: [number, number][] = [pts[0], pts[1]]
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1],
      p1 = pts[i],
      p2 = pts[i + 1],
      p3 = pts[Math.min(pts.length - 1, i + 2)]
    for (let s = 1; s <= segs; s++) {
      const t = s / segs,
        t2 = t * t,
        t3 = t2 * t
      out.push([
        0.5 *
          (2 * p1[0] +
            (-p0[0] + p2[0]) * t +
            (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
            (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 *
          (2 * p1[1] +
            (-p0[1] + p2[1]) * t +
            (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
            (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
      ])
    }
  }
  return out
}
const westCtrl: [number, number][] = [
  [C[0] - jx, C[1]],
  [C[0] - 78, C[1]],
  [C[0] - 145, C[1] - 12],
  [C[0] - 235, C[1] - 38],
  [C[0] - 335, C[1] - 58],
  [C[0] - 450, C[1] - 52]
]
const northCtrl: [number, number][] = [
  [C[0], C[1] - jz],
  [C[0], C[1] - 75],
  [C[0] - 14, C[1] - 150],
  [C[0] - 46, C[1] - 240],
  [C[0] - 96, C[1] - 340],
  [C[0] - 170, C[1] - 450]
]
const southCtrl: [number, number][] = [
  [C[0], C[1] + jz],
  [C[0], C[1] + 75],
  [C[0] + 15, C[1] + 150],
  [C[0] + 48, C[1] + 240],
  [C[0] + 72, C[1] + 340],
  [C[0] + 62, C[1] + 450]
]
const eastCtrl: [number, number][] = [
  [C[0] + jx, C[1]],
  [C[0] + R, C[1]]
]
const westPts = smoothCurve(westCtrl, 4)
const northPts = smoothCurve(northCtrl, 4)
const southPts = smoothCurve(southCtrl, 4)
const rural = smoothCurve(
  [
    [C[0] + R, C[1]],
    [C[0] + 230, C[1] + 25],
    [C[0] + 330, C[1] + 10],
    [C[0] + 440, C[1] + 60],
    [C[0] + 560, C[1] + 40],
    [C[0] + 720, C[1] + 5],
    [C[0] + 900, C[1] - 60],
    [C[0] + 1080, C[1] - 120]
  ],
  3
)
const hillOffset = (x: number, z: number) => {
  const dCity = smooth01(65, 195, Math.hypot(x - C[0], z - C[1]))
  const gx = Math.max(0, G[0] - 6 - x, x - (G[0] + 110))
  const gz = Math.max(0, G[1] - 6 - z, z - (G[1] + 106))
  const dGal = smooth01(12, 75, Math.hypot(gx, gz))
  const dRural = smooth01(46, 135, Math.hypot(x - (C[0] + 325), z - (C[1] + 15)))
  const dFar = smooth01(180, 900, Math.hypot(x - (C[0] + 100), z - (C[1] + 80)))
  const n1 = Math.sin(x * 0.0055 + 0.4) * Math.cos(z * 0.0048 - 0.6) * 0.5 + 0.5
  const n2 = Math.sin(x * 0.013 - z * 0.011 + 1.1) * 0.5 + 0.5
  const mid = (3.5 + n1 * 9.5 + n2 * 4.5) * dCity * dGal * dRural
  const ridge =
    (12 + (Math.sin(x * 0.0021 + 0.3) * Math.cos(z * 0.0019 + 0.8) * 0.5 + 0.5) * 26 + n1 * 10) * dFar * dGal * dCity
  return mid + ridge
}
const rawH = (x: number, z: number) => world.height(x, z) + hillOffset(x, z)
let juncGround = -Infinity
for (let ix = -2; ix <= 2; ix++) {
  for (let iz = -2; iz <= 2; iz++) {
    juncGround = Math.max(juncGround, rawH(C[0] + (ix / 2) * (jx + 1), C[1] + (iz / 2) * (jz + 1)))
  }
}
const urbanH = (x: number, z: number) => {
  const r = rawH(x, z)
  const ex = Math.max(0, Math.abs(x - C[0]) - (jx + 1))
  const ez = Math.max(0, Math.abs(z - C[1]) - (jz + 1))
  const t = smooth01(0, 8, Math.hypot(ex, ez))
  return Math.max(r, juncGround * (1 - t) + r * t)
}
const urbanSegs: { ax: number; az: number; dx: number; dz: number; invL2: number; hw: number }[] = []
for (const [pts, hw] of [
  [
    [
      [C[0] - jx, C[1]],
      [C[0] + R, C[1]]
    ],
    jz
  ],
  [westPts, jz],
  [northPts, jx],
  [southPts, jx]
] as [[number, number][], number][]) {
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1],
      dx = pts[i][0] - ax,
      dz = pts[i][1] - az
    urbanSegs.push({ ax, az, dx, dz, invL2: 1 / (dx * dx + dz * dz || 1), hw })
  }
}
const urbanSidewalkDist = (x: number, z: number) => {
  let d = Math.max(Math.abs(x - C[0]) - jx, Math.abs(z - C[1]) - jz)
  if (Math.abs(x - C[0]) < 480 && Math.abs(z - C[1]) < 480) {
    for (const s of urbanSegs) {
      const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) * s.invL2))
      const ds = Math.hypot(s.ax + s.dx * t - x, s.az + s.dz * t - z) - s.hw
      if (ds < d) d = ds
    }
  }
  return d
}
const lawnBerm = (x: number, z: number) => {
  if (Math.abs(x - C[0]) > 490 || Math.abs(z - C[1]) > 490) return 0
  const d = urbanSidewalkDist(x, z)
  if (d <= -0.35 || d >= 9.0) return 0
  return 0.16 * smooth01(-0.35, 0.12, d) * (1 - smooth01(2.2, 9.0, d))
}
const H = (x: number, z: number) => urbanH(x, z) + lawnBerm(x, z)
const hillyFrame = Object.create(world.frame) as typeof world.frame
hillyFrame.height = H
hillyFrame.sample = (x, z, out) => {
  const s = world.frame.sample(x, z, out)
  s.elevation = H(x, z)
  return s
}

// Position camera on the initial street view before Sky/Grass/Scatter build initial LODs/tiles.
camera.position.set(C[0] + 18, H(C[0], C[1]) + 9.5, C[1] + 22)
controls.target.set(C[0] + 2, H(C[0], C[1]) + 2.2, C[1] - 2)
controls.update()

const sky = await Sky.create({
  renderer,
  scene,
  camera,
  world,
  clock: { date: '2026-07-20T15:30:00Z', paused: true },
  observer: { frame: 'planet', planetCenter: DEMO_GLOBE_PLANET_CENTER },
  atmosphere: DEMO_GLOBE_ATMOSPHERE,
  clouds: DEMO_GLOBE_CLOUDS,
  lighting: {
    shadows: true,
    lightDistance: 220,
    environmentIntensity: 0.4,
    environmentFacesPerFrame: 6,
    fogDensity: 0.00045,
    autoExposure: false
  }
})
setGlobeSkySun(sky, 34, 140)
Object.assign(sky.sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 600 })
sky.sun.shadow.camera.updateProjectionMatrix()
sky.follow(controls.target)

const worldTerrain = await WorldTerrain.create({
  world,
  camera,
  scene,
  origin: worldOrigin,
  createWorker: () => new TerrainWorker(),
  lodFactor: 1.8,
  minChunkSize: 4,
  viewDistance: 240_000,
  receiveShadow: true,
  castShadow: false
})

// Terrain and water around everything: rolling meadow greens + soil/pebble micro-texture & bump,
// stitched smoothly at its outer border under streaming spherical WorldTerrain.
const ground = worldGround(
  {
    sample: (x, z, out) => {
      const s = world.sample(x, z, out)
      s.elevation = H(x, z)
      return s
    },
    ground: (s, sl, w, rgb) => world.ground(s, sl, w, rgb)
  },
  [C[0] + 100, C[1] + 80],
  3600,
  320
)
{
  const gPos = ground.terrain.attributes.position
  const cx = C[0] + 100
  const cz = C[1] + 80
  for (let i = 0; i < gPos.count; i++) {
    const r = Math.hypot(gPos.getX(i) - cx, gPos.getZ(i) - cz)
    if (r > 1350) {
      gPos.setY(i, gPos.getY(i) - smooth01(1350, 1780, r) * 3.5)
    }
  }
  gPos.needsUpdate = true
  ground.terrain.computeVertexNormals()
}
const terrainStates = createMaterialStateUniforms()
const terrainMat = new THREE.MeshStandardNodeMaterial({ vertexColors: false, roughness: 0.94 })
const wp = positionWorld
const pMacro = mx_fractal_noise_float(wp.mul(0.016), 4, 2.1, 0.52)
const pPatch = mx_fractal_noise_float(wp.mul(0.095), 4, 2.0, 0.52)
const pMid = mx_fractal_noise_float(wp.mul(0.55), 3, 2.1, 0.52)
const pSoil = mx_noise_float(wp.mul(3.4))
const pPebble = mx_noise_float(wp.mul(14.0))
const pxFoot = max(length(fwidth(wp)), 1e-5)
const midFade = smoothstep(950, 50, distance(wp, cameraPosition))
const nearFade = smoothstep(280, 22, distance(wp, cameraPosition))
const microFade = smoothstep(0.18, 0.02, pxFoot)
const pebbleMask = smoothstep(0.35, 0.68, pPebble).mul(microFade)
const meadowDeep = mix(
  vec3(0.044, 0.082, 0.018),
  vec3(0.095, 0.16, 0.036),
  smoothstep(-0.4, 0.5, pMacro.mul(0.65).add(pPatch.mul(0.35)))
)
const meadowSun = mix(
  meadowDeep,
  vec3(0.13, 0.2, 0.048),
  smoothstep(-0.2, 0.55, pPatch.mul(0.55).add(pMid.mul(0.45))).mul(0.6)
)
const loamCol = mix(meadowSun, vec3(0.145, 0.125, 0.062), smoothstep(0.45, 0.88, pMid).mul(0.18))
terrainMat.colorNode = loamCol
  .mul(float(1).add(pPatch.mul(0.08)).add(pMid.mul(0.16).mul(midFade)).add(pSoil.mul(0.16).mul(nearFade)))
  .mul(mix(float(1), vec3(0.84, 0.82, 0.78), pebbleMask.mul(0.35)))
terrainMat.roughnessNode = clamp(float(0.95).sub(pSoil.mul(0.05)).sub(pebbleMask.mul(0.07)), 0.74, 1)
terrainMat.normalNode = bump(
  normalView,
  pMid.mul(0.035).mul(midFade).add(pSoil.mul(0.016).mul(nearFade)).add(pPebble.mul(0.005).mul(microFade))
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

// 2. A town junction: primary avenue (x) × minor street (z), curving out into the countryside hills + gravel road leaving east.
const nodes: { x: number; y?: number; z: number }[] = [{ x: C[0], y: urbanH(C[0], C[1]) + 0.06, z: C[1] }]
const edges: RoadNetworkLike['edges'][number][] = []
const addChain = (
  pts: [number, number][],
  startIdx: number,
  edgeSpec: Omit<RoadNetworkLike['edges'][number], 'a' | 'b'>
) => {
  let prev = startIdx
  for (let i = 1; i < pts.length; i++) {
    const idx = nodes.length
    nodes.push({ x: pts[i][0], z: pts[i][1] })
    edges.push({ a: prev, b: idx, ...edgeSpec })
    prev = idx
  }
  return prev
}
addChain(westPts, 0, { type: 'primary', ...avenue, surface: 'asphalt' })
const eastNode = addChain(eastCtrl, 0, { type: 'primary', ...avenue, surface: 'asphalt' })
addChain(northPts, 0, { type: 'minor', ...street, surface: 'asphalt' })
addChain(southPts, 0, { type: 'minor', ...street, surface: 'asphalt' })
addChain(rural, eastNode, { type: 'minor', width: 5, sidewalk: 0, surface: 'gravel' })
const net: RoadNetworkLike = { nodes, edges }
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
  { seed: 3, spacing: 260 },
  hillyFrame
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
const placementsFor = () => [
  ...gallery,
  ruralWell,
  ...decorateRoads(net, world, decorate, { lots, frame: hillyFrame }),
  ...pylons
]

const props = await Props.create({ scene, placements: placementsFor() })

// Road ribbons: the junction square, all 4 continuous filleted corner sidewalk pads,
// the curving urban arms with sidewalks & crosswalks, the gravel road, and the dirt lane.
const dirtP0: [number, number] = [C[0] + 330, C[1] + 10]
const dirtP1: [number, number] = [C[0] + 345, C[1] - 60]
const dirtLen01 = Math.hypot(dirtP1[0] - dirtP0[0], dirtP1[1] - dirtP0[1])
const dirtUx = (dirtP1[0] - dirtP0[0]) / dirtLen01,
  dirtUz = (dirtP1[1] - dirtP0[1]) / dirtLen01
const dirtLx = -dirtUz,
  dirtLz = dirtUx
const dirtApronEnd = 7.5
const dirtStart: [number, number] = [dirtP0[0] + dirtUx * dirtApronEnd, dirtP0[1] + dirtUz * dirtApronEnd]
const dirtPts = smoothCurve(
  [
    dirtStart,
    dirtP1,
    [C[0] + 330, C[1] - 160],
    [C[0] + 310, C[1] - 260],
    [C[0] + 275, C[1] - 375],
    [C[0] + 245, C[1] - 490]
  ],
  3
)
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
    points: westPts,
    ...avenue,
    surface: { lanes: 2, centreLine: 'double', crosswalk: true, stopBar: true }
  }),
  new RoadPath({
    scene,
    height: urbanH,
    points: eastCtrl,
    ...avenue,
    surface: { lanes: 2, centreLine: 'double', crosswalk: true, stopBar: true }
  }),
  new RoadPath({
    scene,
    height: urbanH,
    points: northPts,
    ...street,
    surface: { centreLine: 'dashed', crosswalk: true, stopBar: true }
  }),
  new RoadPath({
    scene,
    height: urbanH,
    points: southPts,
    ...street,
    surface: { centreLine: 'dashed', wear: 0.8, cracks: 0.7, crosswalk: true, stopBar: true }
  }),
  new RoadPath({
    scene,
    height: H,
    offset: 0.09,
    verge: 1.5,
    points: rural,
    width: 5,
    surface: { surface: 'gravel', centreLine: 'none', edgeLines: false }
  }),
  new RoadPath({
    scene,
    height: H,
    offset: 0.09,
    verge: 1.4,
    points: dirtPts,
    width: 3.2,
    surface: { surface: 'dirt', width: 3.2, centreLine: 'none', edgeLines: false }
  })
]
const asphalt = roads[1].surface,
  dirt = roads[6].surface

// Continuous filleted corner sidewalk pads + curb faces filling all 4 intersection quadrants cleanly.
{
  const ix = street.width / 2,
    ox = jx,
    iz = avenue.width / 2,
    oz = jz,
    rc = 1.2
  const yTop = juncGround + 0.21,
    yBot = juncGround + 0.055
  const pos: number[] = [],
    uvs: number[] = [],
    parts: number[] = [],
    idx: number[] = []
  const pushV = (x: number, y: number, z: number, u: number, v: number, part: number) => {
    const k = pos.length / 3
    pos.push(x, y, z)
    uvs.push(u, v)
    parts.push(part)
    return k
  }
  const pushTriUp = (a: number, b: number, c: number) => {
    const ux = pos[b * 3] - pos[a * 3],
      uz = pos[b * 3 + 2] - pos[a * 3 + 2]
    const vx = pos[c * 3] - pos[a * 3],
      vz = pos[c * 3 + 2] - pos[a * 3 + 2]
    if (uz * vx - ux * vz >= 0) idx.push(a, b, c)
    else idx.push(a, c, b)
  }
  const pushQuadFace = (a: number, b: number, c: number, d: number, nx: number, nz: number) => {
    const e1x = pos[b * 3] - pos[a * 3],
      e1y = pos[b * 3 + 1] - pos[a * 3 + 1],
      e1z = pos[b * 3 + 2] - pos[a * 3 + 2]
    const e2x = pos[c * 3] - pos[a * 3],
      e2y = pos[c * 3 + 1] - pos[a * 3 + 1],
      e2z = pos[c * 3 + 2] - pos[a * 3 + 2]
    const tx = e1y * e2z - e1z * e2y,
      tz = e1x * e2y - e1y * e2x
    if (tx * nx + tz * nz >= 0) idx.push(a, b, c, a, c, d)
    else idx.push(a, c, b, a, d, c)
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const curve: [number, number][] = [
        [sx * ox, sz * iz],
        [sx * (ix + rc), sz * iz]
      ]
      for (let stepIdx = 1; stepIdx <= 8; stepIdx++) {
        const th = (stepIdx / 8) * (Math.PI / 2)
        curve.push([sx * (ix + rc * (1 - Math.sin(th))), sz * (iz + rc * (1 - Math.cos(th)))])
      }
      curve.push([sx * ix, sz * oz])
      const oIdx = pushV(C[0] + sx * ox, yTop, C[1] + sz * oz, sx * ox, sz * oz, ROAD_PART.sidewalk)
      const topIds = curve.map(([dx, dz]) => pushV(C[0] + dx, yTop, C[1] + dz, dx, dz, ROAD_PART.sidewalk))
      for (let k = 0; k < topIds.length - 1; k++) pushTriUp(oIdx, topIds[k], topIds[k + 1])
      let sAcc = 0
      for (let k = 0; k < curve.length - 1; k++) {
        const [ax, az] = curve[k],
          [bx, bz] = curve[k + 1]
        const segLen = Math.hypot(bx - ax, bz - az) || 1
        const c0t = pushV(C[0] + ax, yTop, C[1] + az, 0.15, sAcc, ROAD_PART.curb)
        const c0b = pushV(C[0] + ax, yBot, C[1] + az, 0, sAcc, ROAD_PART.curb)
        const c1b = pushV(C[0] + bx, yBot, C[1] + bz, 0, sAcc + segLen, ROAD_PART.curb)
        const c1t = pushV(C[0] + bx, yTop, C[1] + bz, 0.15, sAcc + segLen, ROAD_PART.curb)
        pushQuadFace(c0t, c0b, c1b, c1t, -sx, -sz)
        sAcc += segLen
      }
      const yOuterBot = juncGround - 0.1
      const outerEdges: [[number, number], [number, number], number, number][] = [
        [[sx * ox, sz * iz], [sx * ox, sz * oz], sx, 0],
        [[sx * ox, sz * oz], [sx * ix, sz * oz], 0, sz]
      ]
      for (const [[ax, az], [bx, bz], nx, nz] of outerEdges) {
        const len = Math.hypot(bx - ax, bz - az) || 1
        const c0t = pushV(C[0] + ax, yTop, C[1] + az, 0.15, 0, ROAD_PART.curb)
        const c0b = pushV(C[0] + ax, yOuterBot, C[1] + az, 0, 0, ROAD_PART.curb)
        const c1b = pushV(C[0] + bx, yOuterBot, C[1] + bz, 0, len, ROAD_PART.curb)
        const c1t = pushV(C[0] + bx, yTop, C[1] + bz, 0.15, len, ROAD_PART.curb)
        pushQuadFace(c0t, c0b, c1b, c1t, nx, nz)
      }
    }
  }
  const cPos = new Float32Array(pos),
    cIdx = new Uint32Array(idx)
  const cornerGeo = new THREE.BufferGeometry()
  cornerGeo.setIndex(new THREE.BufferAttribute(cIdx, 1))
  cornerGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3))
  cornerGeo.setAttribute('normal', new THREE.BufferAttribute(computeNormals(cPos, cIdx), 3))
  cornerGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2))
  cornerGeo.setAttribute('roadPart', new THREE.BufferAttribute(new Float32Array(parts), 1))
  cornerGeo.computeBoundingSphere()
  const corners = new THREE.Mesh(cornerGeo, asphalt.material)
  corners.name = 'JunctionCornerSidewalks'
  corners.receiveShadow = true
  scene.add(corners)
}

// Flared bell-mouth apron joining the dirt lane smoothly into the gravel road shoulder without Z-fighting.
{
  const gPos = roads[5].object.geometry.attributes.position
  const gPart = roads[5].object.geometry.attributes.roadPart
  const gUv = roads[5].object.geometry.attributes.uv
  const nearestGravel = (qx: number, qz: number) => {
    let bestY = H(qx, qz) + 0.09,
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
  const yDirtStart = yCnt ? ySum / yCnt : H(dirtStart[0], dirtStart[1]) + 0.09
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
      if (k < stations) y = Math.max(y, H(cx, cz) + 0.07)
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
      [r.hw + vergeW, H(rx, rz) - 0.24, 0]
    ]
  })
  addStrip((r) => {
    const lx = r.x - dirtLx * (r.hw + vergeW),
      lz = r.z - dirtLz * (r.hw + vergeW)
    return [
      [-(r.hw + vergeW), H(lx, lz) - 0.24, 0],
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

// Road clearance helper (with branch bounding boxes) used by grass, roadside trees, and roadbed terrain seating.
type RoadSeg = { ax: number; az: number; dx: number; dz: number; invL2: number; hw: number; urban: boolean }
type RoadBranch = { minX: number; maxX: number; minZ: number; maxZ: number; segs: RoadSeg[] }
const makeBranch = (pts: [number, number][], hw: number, urban: boolean): RoadBranch => {
  const segs: RoadSeg[] = []
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
    if (i > 0) {
      const [ax, az] = pts[i - 1]
      const dx = x - ax,
        dz = z - az
      segs.push({ ax, az, dx, dz, invL2: 1 / (dx * dx + dz * dz || 1), hw, urban })
    }
  }
  const pad = hw + 32
  return { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad, segs }
}
const roadBranches: RoadBranch[] = [
  makeBranch(
    [
      [C[0] - jx, C[1]],
      [C[0] + R, C[1]]
    ],
    jz + 0.4,
    true
  ),
  makeBranch(westPts, jz + 0.4, true),
  makeBranch(northPts, jx + 0.4, true),
  makeBranch(southPts, jx + 0.4, true),
  makeBranch(rural, 3.3, false),
  makeBranch([dirtP0, ...dirtPts], 2.5, false)
]
const roadClearance = (x: number, z: number) => {
  let minD = Infinity
  let isUrban = false
  for (const br of roadBranches) {
    if (x < br.minX || x > br.maxX || z < br.minZ || z > br.maxZ) continue
    for (const s of br.segs) {
      const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) * s.invL2))
      const d = Math.hypot(s.ax + s.dx * t - x, s.az + s.dz * t - z) - s.hw
      if (d < minD) {
        minD = d
        isUrban = s.urban
      }
    }
  }
  const dApron = Math.hypot(x - dirtP0[0], z - dirtP0[1]) - 5.2
  if (z < dirtP0[1] + 1 && dApron < minD) {
    minD = dApron
    isUrban = false
  }
  return { distFromEdge: minD, isUrban }
}

// Subtly seat terrain triangles under road beds (only inside urban carriageways, leaving sidewalk lawns flush).
{
  const gPosAttr = ground.terrain.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < gPosAttr.count; i++) {
    const vx = gPosAttr.getX(i),
      vz = gPosAttr.getZ(i)
    const { distFromEdge, isUrban } = roadClearance(vx, vz)
    const drop = isUrban
      ? 0.12 * (1 - smooth01(-3.4, -2.0, distFromEdge))
      : 0.26 * (1 - smooth01(0.0, 8.0, distFromEdge))
    if (drop > 0.001) gPosAttr.setY(i, gPosAttr.getY(i) - drop)
  }
  gPosAttr.needsUpdate = true
  ground.terrain.computeVertexNormals()
}

// Roadside verge & meadow grass (GrassMap excludes carriageways, sidewalks, and water).
const mapCenter: [number, number] = [C[0] + 30, C[1] + 60]
const mapSize = 1400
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
      const minClear = isUrban ? -0.35 : 0.25
      if (distFromEdge >= minClear) {
        const patch = 0.5 + 0.35 * Math.sin(x * 0.047 + z * 0.031) * Math.cos(x * 0.023 - z * 0.041)
        if (distFromEdge < 6.5) {
          const verge = Math.min(1, (distFromEdge - minClear) / 0.9)
          cov = verge * (isUrban ? 0.96 : 0.98) * (0.86 + 0.14 * patch)
          h = isUrban ? 0.8 : 1.1
        } else if (inGallery(x, z)) {
          cov = 0.96
          h = 0.72
        } else {
          cov = 0.9 + 0.1 * patch
          h = 0.95 + 0.28 * patch
        }
        const dWell = Math.hypot(x - ruralWell.x, z - ruralWell.z)
        if (dWell < 2.2) {
          const wt = Math.max(0, (dWell - 1.0) / 1.2)
          cov = cov * (0.1 + 0.9 * wt)
          h = Math.min(h, 0.18 + h * wt)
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
  maxDistance: 155,
  lods: [
    { distance: 12, density: 1.0, segments: 3 },
    { distance: 28, density: 0.38, segments: 2 },
    { distance: 65, density: 0.09, segments: 1 },
    { distance: 155, density: 0.02, segments: 1 }
  ],
  preset: 'kentuckyBluegrass',
  density: 120,
  clumping: 0.12,
  bladeWidth: 0.056,
  baseColor: '#2a4514',
  tipColor: '#82ae3b',
  bladeHeight: 0.48,
  patchiness: 0.15,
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
  sky.set({ lighting: { environmentIntensity: 0.06 + 0.34 * (1 - n) } })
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
  grass.update(Infinity)
  scatter.update(Infinity)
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
  updateGlobeClipPlanes(camera, DEMO_GLOBE_PLANET_CENTER)
  sky.update()
  syncGlobeTerrain(worldTerrain, world, sky.state.sunDirection, worldOrigin)
  setTreeEnvironment({ sun: sky.sun })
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
