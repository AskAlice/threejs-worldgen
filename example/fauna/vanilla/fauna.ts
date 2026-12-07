import * as THREE from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  cameraWorldMatrix,
  cos,
  distance,
  dot,
  exp,
  float,
  fract,
  length,
  max,
  mix,
  mx_noise_float,
  normalWorld,
  normalize,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4
} from 'three/tsl'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createSample, mulberry32, type LocalFrame } from 'threejs-biomes'
import { cloneBlenderTemplate, loadBlenderAssets } from 'threejs-city'
import { FISH_SPECIES, Fauna, Fish } from 'threejs-fauna'
import { classOf, createPanel, specOptions } from '../../shared/panel'
import { panels } from '../shared/fauna.panel'
import { createGlobeWorld } from '../../shared/globe'
import { createDemoWorld } from '../../shared/shared'
import { applyCleanChromeFromSearch, installDemoShot } from '../../shared/demo-shot'

// Sandbox for threejs-fauna. Default: every fish species swimming in place underwater with PMREM IBL,
// vertical Beer-Lambert depth fog, animated caustics and marine snow. `?world`: coastal river-mouth
// ecosystem with threejs-sky, WorldTerrain PBR riverbed/banks, refractive threejs-water, fish shadows,
// underwater caustics and terrain-clamped underwater camera bounds.
const params = new URLSearchParams(location.search)
applyCleanChromeFromSearch()
const isWorld = params.has('world')
const hud = document.getElementById('hud')

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, forceWebGL: params.has('webgl') })
renderer.toneMapping = THREE.AgXToneMapping
renderer.toneMappingExposure = 1.05
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
document.body.appendChild(renderer.domElement)
await renderer.init()
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, isWorld ? 0.2 : 0.03, isWorld ? 350_000 : 80)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
if (isWorld) controls.maxDistance = 350_000
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})
const spec = panels['threejs-fauna']

const BLENDER_LIVESTOCK_IDS = [
  'livestock-cow-holstein',
  'livestock-cow-brown',
  'livestock-sheep',
  'livestock-pig',
  'livestock-chicken-white',
  'livestock-chicken-brown'
] as const

const LIVESTOCK_OFFSETS: readonly [number, number, number][] = [
  [0, 0, 0.3],
  [3.4, 1.4, -1.1],
  [-3.0, 2.2, 1.9],
  [2.2, -2.8, -2.4],
  [-1.6, -1.8, 0.8],
  [-2.6, -2.4, -0.7]
]

if (isWorld) await worldMode()
else await gallery()

/** Dual-layer warped interference caustics (0..1 bright underwater light filaments, no textures). */
function causticPattern(xz: THREE.Node<'vec2'>, t: THREE.Node<'float'>) {
  const warp = mx_noise_float(vec3(xz.x.mul(0.55), t.mul(0.18), xz.y.mul(0.55))).mul(0.45)
  const p = xz.add(warp)
  const uv1 = p.mul(0.9).add(vec2(t.mul(0.28), t.mul(0.19)))
  const uv2 = p.mul(1.32).sub(vec2(t.mul(0.22), t.mul(-0.27)))
  const w1 = sin(uv1.x.mul(2.1).add(cos(uv1.y.mul(1.9).add(t)))).add(
    cos(uv1.y.mul(2.3).add(sin(uv1.x.mul(1.7).sub(t.mul(0.8)))))
  )
  const w2 = sin(uv2.x.mul(2.7).sub(sin(uv2.y.mul(2.4).add(t.mul(1.1))))).add(
    cos(uv2.y.mul(2.5).add(cos(uv2.x.mul(2.2).add(t.mul(0.7)))))
  )
  const r1 = float(1).sub(abs(w1).mul(0.5).clamp(0, 1))
  const r2 = float(1).sub(abs(w2).mul(0.5).clamp(0, 1))
  return pow(max(r1.mul(r2), 1e-4), 3.0)
}

/** Bakes an underwater PMREM environment (bright cyan Snell's window above, teal seabed bounce below). */
function createUnderwaterEnvironment(r: THREE.WebGPURenderer) {
  const pmrem = new THREE.PMREMGenerator(r)
  const envScene = new THREE.Scene()
  const dir = normalize(positionLocal)
  const up = dir.y
  const sunDir = normalize(vec3(0.28, 0.9, 0.34))
  const sunDot = max(dot(dir, sunDir), 1e-4)

  const abyss = vec3(0.018, 0.09, 0.14)
  const midWater = vec3(0.06, 0.34, 0.45)
  const upperWater = vec3(0.16, 0.68, 0.78)
  const snellWindow = vec3(0.68, 0.96, 1.0)
  const seabedBounce = vec3(0.08, 0.22, 0.25)

  const lower = mix(abyss, seabedBounce, smoothstep(-0.85, -0.05, up))
  const upper = mix(midWater, upperWater, smoothstep(0.0, 0.55, up))
  const snell = smoothstep(0.55, 0.92, up)
  const solar = vec3(0.95, 1.0, 1.0)
    .mul(pow(sunDot, 10))
    .mul(1.4)
    .mul(smoothstep(0.15, 0.65, up))
  const col = mix(lower, mix(upper, snellWindow, snell).add(solar), smoothstep(-0.15, 0.1, up))

  const envMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false })
  envMat.colorNode = col
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), envMat)
  envScene.add(sphere)
  const target = pmrem.fromScene(envScene, 0.02, 0.1, 100)
  return {
    texture: target.texture,
    dispose: () => {
      sphere.geometry.dispose()
      envMat.dispose()
      target.dispose()
      pmrem.dispose()
    }
  }
}

/**
 * Beer-Lambert blue-cyan water-column dome with overhead Snell's window and drifting caustic sunbeams.
 * Uses camera-centered world coordinates so depth tinting reacts naturally as the view tilts up or down.
 */
function createUnderwaterDome(radius: number, uTime: THREE.Node<'float'>, uOpacity: THREE.Node<'float'>) {
  const dir = normalize(positionWorld.sub(cameraPosition))
  const up = dir.y
  // Optical depth factor increases smoothly looking downward (Beer-Lambert cyan-blue water column).
  const downDepth = float(1).sub(up).mul(1.8)
  const beerLambert = exp(vec3(0.52, 0.19, 0.11).negate().mul(downDepth))
  const baseColumn = vec3(0.14, 0.66, 0.78).mul(beerLambert)
  const snell = smoothstep(0.45, 0.94, up)
  const sunDir = normalize(vec3(0.28, 0.9, 0.34))
  const sunGlow = pow(max(dot(dir, sunDir), 1e-4), 8)
    .mul(0.65)
    .mul(smoothstep(0.1, 0.6, up))

  // Animated volumetric sunbeams streaming down from the surface ripples.
  const beamAngle = dir.x.mul(7.5).add(dir.z.mul(5.8))
  const shafts = pow(
    max(
      sin(beamAngle.add(uTime.mul(0.55)))
        .mul(0.5)
        .add(0.5),
      1e-4
    ),
    3.0
  )
    .mul(
      pow(
        max(
          cos(dir.z.mul(9.2).sub(uTime.mul(0.4)))
            .mul(0.5)
            .add(0.5),
          1e-4
        ),
        2.0
      )
    )
    .mul(smoothstep(-0.25, 0.65, up))
    .mul(float(1).sub(snell.mul(0.5)))

  const col = mix(baseColumn, vec3(0.45, 0.88, 0.96), snell.mul(0.82))
    .add(vec3(0.32, 0.72, 0.82).mul(shafts.mul(0.36)))
    .add(vec3(0.75, 0.96, 1.0).mul(sunGlow))

  const mat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    transparent: true,
    fog: false
  })
  mat.colorNode = vec4(col, uOpacity)
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 36, 24), mat)
  mesh.name = 'UnderwaterDome'
  mesh.frustumCulled = false
  return mesh
}

/**
 * Instanced camera-facing marine snow flecks wrapping seamlessly inside a box around the camera.
 * Clips strictly below `uWaterLevel` so particles never appear above the water surface.
 */
function createMarineSnow(
  count: number,
  boxSize: [number, number, number],
  uTime: THREE.Node<'float'>,
  uWaterLevel: THREE.Node<'float'>
) {
  const geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3)
  )
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2))
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1))

  const rand = mulberry32(4207)
  const aRand = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    aRand[i * 4] = rand()
    aRand[i * 4 + 1] = rand()
    aRand[i * 4 + 2] = rand()
    aRand[i * 4 + 3] = rand()
  }
  geo.setAttribute('aSnow', new THREE.InstancedBufferAttribute(aRand, 4))
  geo.instanceCount = count
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6)

  const aSnow = attribute('aSnow', 'vec4')
  const box = vec3(...boxSize)
  const half = box.mul(0.5)
  const fall = uTime.mul(mix(0.05, 0.14, aSnow.w))
  const sway = vec3(
    sin(uTime.mul(0.55).add(aSnow.w.mul(19))).mul(0.14),
    float(0),
    cos(uTime.mul(0.45).add(aSnow.x.mul(17))).mul(0.14)
  )
  const basePos = vec3(aSnow.x, aSnow.y, aSnow.z)
    .mul(box)
    .add(vec3(0, fall.negate(), 0))
    .add(sway)
  const wrapped = fract(basePos.sub(cameraPosition).add(half).div(box)).mul(box).sub(half).add(cameraPosition)

  const camRight = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz
  const camUp = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz
  const size = mix(0.0045, 0.013, aSnow.w)

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: true
  })
  mat.positionNode = wrapped
    .add(camRight.mul(positionGeometry.x.mul(size)))
    .add(camUp.mul(positionGeometry.y.mul(size)))
  const radial = float(1).sub(smoothstep(0.08, 0.5, length(uv().sub(0.5))))
  const belowSurface = float(1).sub(smoothstep(uWaterLevel.sub(0.25), uWaterLevel.sub(0.05), wrapped.y))
  const glint = mix(
    0.22,
    0.55,
    pow(
      max(
        sin(uTime.mul(1.8).add(aSnow.w.mul(40)))
          .mul(0.5)
          .add(0.5),
        1e-4
      ),
      2.0
    )
  )
  mat.colorNode = vec4(vec3(0.76, 0.93, 0.98), radial.mul(glint).mul(belowSurface))

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'MarineSnow'
  mesh.frustumCulled = false
  return mesh
}

async function gallery() {
  const underwaterEnv = createUnderwaterEnvironment(renderer)
  scene.environment = underwaterEnv.texture
  scene.environmentIntensity = 1.15
  scene.background = new THREE.Color('#093c52')
  scene.fog = new THREE.FogExp2('#0b4861', 0.072)

  const sun = new THREE.DirectionalLight('#d8f8ff', 3.4)
  sun.position.set(2.4, 7.5, 3.6)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.02
  Object.assign(sun.shadow.camera, { left: -3.5, right: 3.5, top: 3.5, bottom: -3.5, near: 1, far: 20 })
  scene.add(sun, new THREE.HemisphereLight('#7ce6f6', '#163a47', 1.15))

  const uTime = uniform(0)
  const dome = createUnderwaterDome(42, uTime, uniform(1))
  scene.add(dome)

  // Rippled sandy gallery seabed catching fish shadows and animated sunlight caustics.
  const bedGeo = new THREE.PlaneGeometry(64, 64, 80, 80).rotateX(-Math.PI / 2)
  const bedPos = bedGeo.attributes.position
  for (let i = 0; i < bedPos.count; i++) {
    const x = bedPos.getX(i),
      z = bedPos.getZ(i)
    const ripple = Math.sin(x * 2.1 + Math.cos(z * 1.4) * 0.7) * 0.035 + Math.cos(z * 1.7 - x * 0.9) * 0.02
    bedPos.setY(i, -0.72 + ripple)
  }
  bedGeo.computeVertexNormals()
  const bedMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 })
  const grain = mx_noise_float(vec3(positionWorld.x.mul(7), 0, positionWorld.z.mul(7)))
  const sandBase = mix(vec3(0.42, 0.44, 0.36), vec3(0.58, 0.56, 0.45), grain.mul(0.5).add(0.5))
  const caust = causticPattern(positionWorld.xz.mul(1.15), uTime)
  bedMat.colorNode = sandBase.mul(float(1).add(caust.mul(1.45))).add(vec3(0.18, 0.42, 0.46).mul(caust.mul(0.45)))
  const seabed = new THREE.Mesh(bedGeo, bedMat)
  seabed.receiveShadow = true
  seabed.name = 'GallerySeabed'
  scene.add(seabed)

  const snow = createMarineSnow(320, [7.5, 4.5, 6.5], uTime, uniform(100))
  scene.add(snow)

  const ids = Object.keys(FISH_SPECIES)
  const fishes = await Promise.all(ids.map((preset, i) => Fish.create({ renderer, scene, preset, seed: i + 1 })))
  fishes.forEach((f, i) => {
    // Gallery: each fish shown about 0.6 m long so small and large species compare by shape.
    const k = 0.6 / FISH_SPECIES[ids[i]].length
    f.object.scale.setScalar(k)
    f.object.position.set((i % 4) * 0.9 - 1.35, 1.4 - Math.floor(i / 4) * 0.7, 0)
    f.object.rotation.y = Math.PI / 2
  })
  camera.position.set(0, 0.7, 3.4)
  controls.target.set(0, 0.7, 0)
  installDemoShot({ camera, controls, scene, renderer, extras: { fishes, ids } })
  const all = {
    set: (input: object) => {
      for (const f of fishes) f.set(input)
    }
  }
  createPanel(
    [
      {
        name: 'threejs-fauna',
        classes: [
          classOf('all fish', all, { speed: 1, turn: 0 }, { ranges: { speed: [0, 4], turn: [-1, 1] } }),
          ...fishes.map((f, i) => classOf(`Fish: ${ids[i]}`, f, f.settings, specOptions(spec.Fish)))
        ]
      }
    ],
    { title: 'threejs-fauna' }
  )

  const start = performance.now()
  renderer.setAnimationLoop(() => {
    const t = (performance.now() - start) / 1000
    uTime.value = t
    for (const f of fishes) f.uniforms.caustics.value.set(0.32, t)
    controls.update()
    // Keep camera above the sandy seabed.
    if (camera.position.y < -0.35) {
      camera.position.y = -0.35
      camera.lookAt(controls.target)
    }
    dome.position.copy(camera.position)
    renderer.render(scene, camera)
    if (hud) hud.textContent = `${ids.length} species · one InstancedMesh each`
  })
  addEventListener('beforeunload', () => underwaterEnv.dispose())
}

function mountLivestockHerd(
  group: THREE.Group,
  templates: ReadonlyMap<string, THREE.Object3D>,
  frame: LocalFrame,
  seaLevel: number
) {
  const probe = createSample(8)
  let px = 0
  let pz = 0
  let found = false
  for (let r = 18; r <= 200 && !found; r += 6) {
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2
      const x = Math.cos(ang) * r
      const z = Math.sin(ang) * r
      frame.sample(x, z, probe, 1)
      if (!Number.isNaN(probe.waterLevel) || probe.elevation <= seaLevel + 0.8) continue
      let dryClear = true
      for (const [ox, oz] of [
        [4, 0],
        [-4, 0],
        [0, 4],
        [0, -4]
      ]) {
        frame.sample(x + ox, z + oz, probe, 1)
        if (!Number.isNaN(probe.waterLevel) || probe.elevation <= seaLevel + 0.4) {
          dryClear = false
          break
        }
      }
      if (dryClear) {
        px = x
        pz = z
        found = true
        break
      }
    }
  }
  if (!found) return
  group.clear()
  BLENDER_LIVESTOCK_IDS.forEach((id, i) => {
    const tpl = templates.get(id)
    if (!tpl) return
    const [dx, dz, yaw] = LIVESTOCK_OFFSETS[i]
    frame.sample(px + dx, pz + dz, probe, 1)
    const dry = Number.isNaN(probe.waterLevel)
    const ax = dry ? px + dx : px
    const az = dry ? pz + dz : pz
    const inst = cloneBlenderTemplate(tpl)
    inst.position.set(ax, frame.height(ax, az), az)
    inst.rotation.y = yaw
    group.add(inst)
  })
}

async function worldMode() {
  const center: [number, number] = [0, 0]
  const underwaterEnv = createUnderwaterEnvironment(renderer)
  camera.position.set(-28, 20, 48)
  controls.target.set(25, 0.4, 0)
  controls.maxDistance = 350_000
  controls.update()

  const env = await createDemoWorld({
    omit: ['props', 'vehicles'],
    renderer,
    scene,
    camera,
    controls,
    seed: 26,
    near: 0.1,
    exposure: 1.05,
    clearRadius: 18,
    water: { prepass: true, riverMaxDistance: 2000 },
    terrain: {
      buildBudget: 12,
      jobsPerWorker: 4,
      castShadow: true,
      receiveShadow: true,
      material: { detail: 1.2, detailScale: 1.5, bump: 1.4, detailDistance: 260 }
    },
    sky: {
      elevation: 36,
      azimuth: 145,
      shadowRange: 65,
      shadowDistance: 120,
      shadowMapSize: 2048,
      clock: { date: '2026-08-12T15:30:00Z', paused: true },
      lighting: {
        shadows: true,
        lightDistance: 120,
        fog: true,
        fogDensity: 0.00045,
        environment: true,
        environmentIntensity: 0.72,
        autoExposure: false
      },
      skyFog: true
    }
  })
  const world = env.world!
  const frame = world.frame
  const origin = world.frame.origin
  const sky = env.sky!
  const terrain = env.terrain!
  const prepass = env.waterPrepass
  const ocean = env.ocean!
  const rivers = env.rivers!
  rivers.set({ absorption: [0.58, 0.24, 0.15], scatterColor: '#134248' })
  let skyEnvTex = scene.environment

  const uTime = uniform(0)
  const uSubmersion = uniform(0)
  const uWaterLevel = uniform(world.options.seaLevel)
  const underwaterDome = createUnderwaterDome(9000, uTime, uSubmersion)
  underwaterDome.visible = false
  scene.add(underwaterDome)

  // Enrich submerged riverbeds & shallow shelves with procedural gravel variation + animated sunlight caustics.
  // Evaluated unconditionally outside any `If` so WGSL derivative control flow stays uniform.
  const baseTerrainColor = terrain.material.colorNode
  if (baseTerrainColor) {
    const climate = attribute<'vec4'>('climate', 'vec4')
    const aboveSea = climate.x
    const river = climate.z
    const submerged = max(float(1).sub(smoothstep(-0.35, 0.12, aboveSea)), smoothstep(0.18, 0.36, river))
    const distFade = float(1).sub(smoothstep(18, 90, distance(positionWorld, cameraPosition)))
    const gravelFine = mx_noise_float(vec3(positionWorld.x.mul(14), 0, positionWorld.z.mul(14)))
    const gravelCoarse = mx_noise_float(vec3(positionWorld.x.mul(3.8), 1.7, positionWorld.z.mul(3.8)))
    const gravel = gravelCoarse.mul(0.14).add(gravelFine.mul(0.09)).mul(distFade)
    const gravelZone = max(smoothstep(0.12, 0.45, river), float(1).sub(smoothstep(-0.2, 0.9, aboveSea)))

    const depthBelow = max(float(0), aboveSea.negate()).add(river.mul(0.75))
    const depthAtten = exp(depthBelow.mul(-0.55))
    const caustWeight = mix(float(0.12), float(0.45), uSubmersion)
    const caust = causticPattern(positionWorld.xz.mul(0.9), uTime)
      .mul(submerged)
      .mul(depthAtten)
      .mul(smoothstep(0.1, 0.65, normalWorld.y))
      .mul(distFade)
      .mul(caustWeight)

    const enriched = baseTerrainColor
      .mul(float(1).add(gravel.mul(gravelZone)))
      .mul(float(1).add(caust.mul(0.55)))
      .add(vec3(0.05, 0.14, 0.16).mul(caust.mul(0.16)))
    terrain.material.colorNode = enriched
    terrain.material.needsUpdate = true
  }

  const snow = createMarineSnow(300, [14, 7, 14], uTime, uWaterLevel)
  snow.visible = false
  scene.add(snow)

  const fauna = await Fauna.create({
    camera,
    scene,
    renderer,
    world,
    origin,
    predators: [{ object: camera, radius: 3 }],
    fish: { castShadow: true, receiveShadow: true },
    birds: { castShadow: true, receiveShadow: true }
  })
  const livestockGroup = new THREE.Group()
  livestockGroup.name = 'BlenderLivestock'
  scene.add(livestockGroup)
  void loadBlenderAssets(BLENDER_LIVESTOCK_IDS, { fallback: false }).then((templates) => {
    mountLivestockHerd(livestockGroup, templates, frame, world.options.seaLevel)
  })
  Object.assign(globalThis, { fauna, THREE, world, terrain, sky, ocean, rivers, camera, controls, livestockGroup })
  installDemoShot({ camera, controls, scene, renderer, extras: { fauna, livestockGroup } })

  // A layer per kind; its settings minus the predators (the camera: not JSON, and skipped in the panel).
  const kind = (name: 'fish' | 'birds') => ({ set: (input: object) => fauna.set({ [name]: input }) })
  createPanel(
    [
      {
        name: 'threejs-fauna',
        classes: [
          classOf(
            'FishSchools',
            kind('fish'),
            { ...fauna.layers.fish?.settings, predators: [] },
            specOptions(spec.FishSchools)
          ),
          classOf(
            'BirdFlocks',
            kind('birds'),
            { ...fauna.layers.birds?.settings, predators: [] },
            specOptions(spec.BirdFlocks)
          )
        ]
      }
    ],
    { title: 'threejs-fauna' }
  )

  const sample = createSample(8)
  const camSample = createSample(8)
  const underwaterShallow = new THREE.Color('#0c4c63')
  const underwaterDeep = new THREE.Color('#06283a')
  const underwaterFog = new THREE.Color()
  const skyFog = new THREE.Color()

  const safeGroundY = (x: number, z: number) => {
    let maxH = frame.height(center[0] + x, center[1] + z)
    for (const [ox, oz] of [
      [0.4, 0],
      [-0.4, 0],
      [0, 0.4],
      [0, -0.4]
    ]) {
      const h = frame.height(center[0] + x + ox, center[1] + z + oz)
      if (h > maxH) maxH = h
    }
    return maxH
  }

  const start = performance.now()
  let last = start
  renderer.setAnimationLoop(() => {
    const now = performance.now()
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000))
    last = now
    uTime.value = (now - start) / 1000

    controls.update()
    // Clamp camera & target cleanly above the riverbed/terrain skirts so close-ups never clip ground.
    const minTargetY = frame.height(center[0] + controls.target.x, center[1] + controls.target.z) + 0.12
    if (controls.target.y < minTargetY) controls.target.y = minTargetY
    const minCamY = safeGroundY(camera.position.x, camera.position.z) + 0.35
    if (camera.position.y < minCamY) {
      camera.position.y = minCamY
      camera.lookAt(controls.target)
    }

    frame.sample(center[0] + camera.position.x, center[1] + camera.position.z, camSample, 1)
    const waterLevelAtCam = Number.isNaN(camSample.waterLevel) ? world.options.seaLevel : camSample.waterLevel
    const depthBelow = Math.max(0, waterLevelAtCam - camera.position.y)
    const submersion = THREE.MathUtils.smoothstep(waterLevelAtCam - camera.position.y, -0.05, 0.18)

    env.update(dt)
    if (scene.environment && scene.environment !== underwaterEnv.texture) {
      skyEnvTex = scene.environment
      ocean.set({ environment: skyEnvTex })
      rivers.set({ environment: skyEnvTex })
    }

    scene.environment = submersion > 0.5 ? underwaterEnv.texture : skyEnvTex
    scene.environmentIntensity = THREE.MathUtils.lerp(0.72, 1.15, submersion)
    uSubmersion.value = submersion
    uWaterLevel.value = waterLevelAtCam

    const showSky = submersion < 0.96
    sky.dome.visible = showSky
    sky.clouds.object.visible = showSky
    sky.stars.object.visible = showSky
    underwaterDome.visible = submersion > 0.01
    underwaterDome.position.copy(camera.position)
    snow.visible = submersion > 0.01

    if (scene.fog instanceof THREE.FogExp2) {
      skyFog.copy(scene.fog.color)
      underwaterFog.copy(underwaterShallow).lerp(underwaterDeep, THREE.MathUtils.clamp(depthBelow / 10, 0, 1))
      scene.fog.color.copy(skyFog).lerp(underwaterFog, submersion)
      scene.fog.density = THREE.MathUtils.lerp(0.00045, 0.048, submersion)
    }

    if (submersion < 0.98) prepass?.update(renderer, scene)
    renderer.render(scene, camera)

    const t = controls.target
    frame.sample(center[0] + t.x, center[1] + t.z, sample, 1)
    const f = fauna.layers.fish?.stats,
      b = fauna.layers.birds?.stats
    if (hud)
      hud.textContent = [
        `fish: ${f?.animals ?? 0} in ${f?.groups ?? 0} schools · ${f?.pending ?? 0} tiles pending`,
        `birds: ${b?.animals ?? 0} in ${b?.groups ?? 0} flocks`,
        `target: ${sample.waterLevel === sample.waterLevel ? `${(sample.waterLevel - sample.elevation).toFixed(1)} m of ${sample.river > 0.25 ? 'river' : 'sea'} water` : 'dry'} · ${sample.temperature.toFixed(1)} °C`
      ].join('\n')
  })

  addEventListener('beforeunload', () => {
    underwaterEnv.dispose()
    env.dispose()
  })
}
