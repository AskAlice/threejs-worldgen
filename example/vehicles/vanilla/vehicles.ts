import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  abs,
  attribute,
  float,
  floor,
  fract,
  hash,
  max,
  mix,
  mx_noise_float,
  normalLocal,
  positionLocal,
  positionWorld,
  smoothstep,
  step,
  uniform,
  vec2,
  vec3
} from 'three/tsl'
import { RoadGraph } from 'threejs-city'
import { ROAD_PART, RoadSurface } from 'threejs-props'
import { Sky } from 'threejs-sky'
import {
  DEFAULT_VEHICLE,
  Fleet,
  Traffic,
  VEHICLE_KINDS,
  VEHICLE_TYPES,
  Vehicle,
  VehicleExhaust,
  WheelInteractors,
  circlePoints,
  defaultParams,
  fieldRoute,
  type FleetEnvironment,
  type FleetGroup,
  type VehicleType
} from 'threejs-vehicles'
import { Ocean, type WaveOptions } from 'threejs-water'
import {
  StateLook,
  applyMaterialStatesTo,
  createMaterialStateUniforms,
  type MaterialStateUniforms
} from 'threejs-weathering'
import { patch, type Ranges } from '../../shared/options-gui'
import { classOf, createPanel, type PanelClass } from '../../shared/panel'
import {
  FIELD,
  GALLERY_ROWS,
  JUNCTION,
  SMOKE,
  fieldMesh,
  junctionLoop,
  junctionMesh,
  pullAway,
  rowPosition,
  skyEnvironment,
  smokeGroups,
  smokeMesh,
  threeQuarter
} from '../shared/vehicles-rows'

// threejs-vehicles sandbox. Default: a studio tarmac gallery of every vehicle type organized into
// real-scale and comparative scale zones, plus real-scale rows of the car lookalikes, pickups, trucks
// and tractors behind it (`?row=cars&focus=2` frames one exhibit in a ¾ view).
// `?scene`: a live scene with Sky, Ocean synced with Fleet waves, weathered textured ground & roads,
// windowed buildings, collision-avoiding Traffic on a road graph, a train, harbour boats, a carrier
// with parked jets, planes overhead, a rocket launch, and GPU VehicleExhaust, with weather & night toggles.
const params = new URLSearchParams(location.search)
const hud = document.getElementById('hud')!

const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: params.has('webgl') })
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.AgXToneMapping
document.body.appendChild(renderer.domElement)
await renderer.init()

const scene = new THREE.Scene()
const day = new THREE.Color('#9cc4e4'),
  night = new THREE.Color('#0b1220'),
  dayFog = new THREE.Color('#a8c4dc'),
  nightFog = new THREE.Color('#0b1220'),
  daySun = new THREE.Color('#fff4e0'),
  nightMoon = new THREE.Color('#7490cc')
scene.background = day.clone()
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 30_000)
const sun = new THREE.DirectionalLight('#fff4e0', 3)
sun.position.set(300, 500, 200)
const hemi = new THREE.HemisphereLight('#cfe3ff', '#4a5040', 1.1)
scene.add(sun, sun.target, hemi)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth, innerHeight)
})

let nightHook: ((n: number) => void) | null = null

/** Day/night: dims lights, IBL environment and fog, and switches headlights and windows on. */
function setNight(n: number) {
  ;(scene.background as THREE.Color).copy(day).lerp(night, n)
  if (scene.fog) scene.fog.color.copy(dayFog).lerp(nightFog, n)
  scene.environmentIntensity = 0.85 * (1 - n) + 0.14 * n
  sun.intensity = 3 * (1 - n) + 0.14 * n
  sun.color.copy(daySun).lerp(nightMoon, n)
  hemi.intensity = 1.1 * (1 - n) + 0.18 * n
  nightHook?.(n)
}

let frames = 0,
  fps = 0,
  lastFps = performance.now()
function tickFps() {
  frames++
  const now = performance.now()
  if (now - lastFps > 500) {
    fps = (frames * 1000) / (now - lastFps)
    frames = 0
    lastFps = now
  }
}

if (params.has('scene')) await liveScene()
else gallery()

function createStudioTarmac(weather: MaterialStateUniforms, look: StateLook): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(680, 620).rotateX(-Math.PI / 2).translate(10, -0.01, 130)
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0.02 })
  const p = positionWorld
  const grain = mx_noise_float(p.mul(2.8))
    .mul(0.035)
    .add(mx_noise_float(p.mul(0.22)).mul(0.04))
  // Concrete apron expansion joints (10 m bays) — architectural tarmac, not a wireframe grid.
  const gx = abs(fract(p.x.div(10).add(0.5)).sub(0.5)).mul(10)
  const gz = abs(fract(p.z.div(10).add(0.5)).sub(0.5)).mul(10)
  const seam = float(1).sub(smoothstep(0.015, 0.06, gx).mul(smoothstep(0.015, 0.06, gz)))

  // Studio zones: concrete-grey showcase bays around front exhibits & rows, dark tarmac elsewhere.
  const inFront = smoothstep(32, 26, p.z).mul(smoothstep(-32, -26, p.z))
  const inRows = smoothstep(33, 38, p.z)
    .mul(smoothstep(235, 225, p.z))
    .mul(smoothstep(42, 34, abs(p.x)))
  const padMask = max(inFront, inRows.mul(0.65))
  const baseAsphalt = vec3(0.18, 0.195, 0.215).add(grain)
  const concretePad = vec3(0.32, 0.335, 0.35).add(grain.mul(0.9))
  let col = mix(baseAsphalt, concretePad, padMask).mul(float(1).sub(seam.mul(0.28)))

  // Painted studio tarmac markings: yellow safety divider stripe at z = 28 and scale-zone borders.
  const stripe = float(1)
    .sub(smoothstep(0.06, 0.14, abs(p.z.sub(28))))
    .mul(smoothstep(78, 72, abs(p.x.sub(12))))
  const zoneDiv1 = float(1)
    .sub(smoothstep(0.04, 0.11, abs(p.x.add(10))))
    .mul(smoothstep(26, 20, p.z))
    .mul(smoothstep(-26, -20, p.z))
  const zoneDiv2 = float(1)
    .sub(smoothstep(0.04, 0.11, abs(p.x.sub(42))))
    .mul(smoothstep(26, 20, p.z))
    .mul(smoothstep(-26, -20, p.z))
  const mark = max(stripe, max(zoneDiv1, zoneDiv2))
  col = mix(col, vec3(0.84, 0.64, 0.16), mark.mul(0.9))

  mat.colorNode = col
  mat.roughnessNode = mix(float(0.86), float(0.76), padMask).add(seam.mul(0.08)).clamp(0.1, 1)
  applyMaterialStatesTo(
    mat,
    { wetness: weather.wetness, snow: weather.snow, burn: weather.burn, damage: weather.damage },
    { look }
  )
  const ground = new THREE.Mesh(geo, mat)
  ground.receiveShadow = true
  return ground
}

function gallery() {
  skyEnvironment(renderer, scene, 0.85)
  scene.fog = new THREE.Fog(dayFog.clone(), 240, 1600)
  const galleryWeather = createMaterialStateUniforms()
  const galleryLook = new StateLook()
  scene.add(createStudioTarmac(galleryWeather, galleryLook))

  renderer.shadowMap.enabled = true
  sun.castShadow = true
  sun.shadow.mapSize.set(4096, 4096)
  sun.shadow.bias = -0.0003
  sun.shadow.normalBias = 0.02
  Object.assign(sun.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, near: 1, far: 1600 })
  sun.position.set(180, 300, 340)
  sun.target.position.set(0, 0, 90)
  const shared = structuredClone(DEFAULT_VEHICLE) as Record<string, any>
  shared.speed = 6
  for (const k of ['type', 'params', 'tint', 'heading']) delete shared[k]

  // Comparative scale zones on the studio apron:
  // 1) Land 1:1 zone (car, pickup, bicycle, tractor, truck) at honest real-world proportions;
  // 2) Rail & Sea zone (boats at real/half scale; liner & carrier on scale-model plinths);
  // 3) Air & Space zone (aircraft & launch pad on scale-model plinths).
  interface BayLayout {
    x: number
    z: number
    scale: number
    yaw?: number
    plinthRadius?: number
  }
  const bays: Record<VehicleType, BayLayout> = {
    car: { x: -46, z: -13, scale: 1 },
    pickup: { x: -38, z: -13, scale: 1 },
    bicycle: { x: -31, z: -13, scale: 1 },
    tractor: { x: -22, z: -13, scale: 1 },
    truck: { x: -34, z: 7, scale: 0.9, yaw: Math.PI / 2 },
    'fishing-boat': { x: -2, z: -13, scale: 0.72, plinthRadius: 6 },
    speedboat: { x: 8, z: -13, scale: 1, plinthRadius: 5 },
    hovercraft: { x: 19, z: -13, scale: 0.52, plinthRadius: 6.5 },
    'cruise-liner': { x: 32, z: -13, scale: 0.06, plinthRadius: 7 },
    train: { x: 8, z: 8, scale: 0.28, yaw: Math.PI / 2, plinthRadius: 8.5 },
    'aircraft-carrier': { x: 30, z: 8, scale: 0.048, plinthRadius: 8 },
    airplane: { x: 52, z: -13, scale: 0.28, plinthRadius: 6.5 },
    'fighter-jet': { x: 66, z: -13, scale: 0.56, plinthRadius: 6 },
    rocket: { x: 59, z: 8, scale: 0.22, plinthRadius: 6 }
  }
  const plinthMat = new THREE.MeshStandardNodeMaterial({ color: '#24272c', roughness: 0.68, metalness: 0.15 })
  const plinthTrimMat = new THREE.MeshStandardNodeMaterial({ color: '#c49a2c', roughness: 0.5, metalness: 0.2 })

  const vehicles = VEHICLE_TYPES.map((type, i) => {
    const v = new Vehicle(
      { ...shared, type, seed: i + 1, params: type === 'train' ? { wagons: 2 } : {} },
      { look: galleryLook }
    )
    const bay = bays[type]
    const m = v.fleet.sim.models[0]
    const minY = Math.min(...m.parts.map((p) => p.mesh.bounds[1]))
    const pivot = new THREE.Group()
    const plinthH = bay.plinthRadius ? 0.22 : 0
    if (bay.plinthRadius) {
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(bay.plinthRadius, bay.plinthRadius + 0.25, plinthH, 32),
        plinthMat
      )
      base.position.y = plinthH / 2
      base.receiveShadow = base.castShadow = true
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(bay.plinthRadius - 0.14, bay.plinthRadius - 0.02, 48).rotateX(-Math.PI / 2),
        plinthTrimMat
      )
      ring.position.y = plinthH + 0.004
      pivot.add(base, ring)
    }
    pivot.position.set(bay.x, 0, bay.z)
    v.object.scale.setScalar(bay.scale)
    v.object.position.y = plinthH - minY * bay.scale
    if (bay.yaw) v.object.rotation.y = bay.yaw
    pivot.add(v.object)
    scene.add(pivot)
    return { v, pivot }
  })
  camera.position.set(12, 22, 58)
  controls.target.set(8, 2, 2)

  // Real-scale rows, facing the camera's side of the gallery (+z), wheels turning with `speed`.
  const rows = GALLERY_ROWS.map((row, r) =>
    row.items.map((item, i) => {
      const v = new Vehicle(
        { ...shared, type: item.type, params: item.params, seed: 11 + r * 17 + i },
        { look: galleryLook }
      )
      const [x, z] = rowPosition(r, i)
      v.object.position.set(x, 0, z)
      v.fleet.object.traverse((o) => {
        o.castShadow = o.receiveShadow = true
      })
      scene.add(v.object)
      return { v, item, x, z }
    })
  )
  // A road train on a loop through a large-radius junction: trailers off-track inside the kerb, not over it.
  scene.add(junctionMesh())
  const junction = new Fleet({
    seed: 4,
    groups: [
      {
        type: 'truck',
        count: 1,
        params: { trailers: 3, trailer: 'mixed', cab: 'conventional', sleeper: true },
        speed: [9, 9],
        route: { kind: 'path', points: junctionLoop().points, closed: true, smooth: 1 }
      }
    ]
  })
  scene.add(junction.object)
  // A tractor working a field in rows, its wheel footprints (the grass interactor data) marked on the soil.
  scene.add(fieldMesh())
  const field = new Fleet({
    seed: 2,
    groups: [
      {
        type: 'tractor',
        count: 1,
        params: { family: 'green', implement: 'seeder' },
        speed: [3.5, 3.5],
        route: fieldRoute(FIELD.center, FIELD.rows, FIELD.spacing, FIELD.length)
      }
    ]
  })
  scene.add(field.object)
  const prints = new WheelInteractors(field)
  const marks = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicNodeMaterial({ color: '#ffd24a', transparent: true, opacity: 0.35, depthWrite: false }),
    16
  )
  marks.frustumCulled = false
  scene.add(marks)
  const showPrints = () => {
    const m = new THREE.Matrix4()
    prints.interactors.forEach((it, i) =>
      marks.setMatrixAt(
        i,
        m
          .makeScale(it.radius, 1, it.radius)
          .setPosition(it.object.position.x, it.object.position.y + 0.06, it.object.position.z)
      )
    )
    marks.count = prints.interactors.length
    marks.instanceMatrix.needsUpdate = true
  }
  // Smoke and exhaust: a steam and a diesel train, a truck pulling away, cars in cold, humid air.
  scene.add(smokeMesh())
  const smoke = new Fleet({ seed: 3, groups: smokeGroups() })
  scene.add(smoke.object)
  const exhaust = new VehicleExhaust(smoke, { temperature: -4, humidity: 0.85 })
  const rowName = params.get('row')
  const focus = (r: number, i: number, side = 1) => {
    const { v, x, z } = rows[r][i]
    const m = v.fleet.sim.models[0]
    const view = threeQuarter(x, z, m.size[2], m.size[1], side)
    camera.position.set(...view.position)
    controls.target.set(...view.target)
  }
  if (rowName === 'smoke') {
    camera.position.set(SMOKE.center[0] + 70, 32, SMOKE.center[2] - 95)
    controls.target.set(SMOKE.center[0], 4, SMOKE.center[2] - 20)
  } else if (rowName === 'field') {
    camera.position.set(FIELD.center[0] + 40, 30, FIELD.center[2] - 55)
    controls.target.set(FIELD.center[0], 0, FIELD.center[2] - 10)
  } else if (rowName === 'junction') {
    const [x0, z0] = JUNCTION.min
    camera.position.set(x0 - 45, 38, z0 - 40)
    controls.target.set(x0 + 25, 0, z0 + 25)
  } else if (rowName) {
    const r = Math.max(
      0,
      GALLERY_ROWS.findIndex((row) => row.name === rowName)
    )
    const i = params.has('focus') ? Number(params.get('focus')) : -1
    if (i >= 0) focus(r, i, Number(params.get('side') ?? 1))
    else {
      const [x0, z] = rowPosition(r, 0),
        [x1] = rowPosition(r, GALLERY_ROWS[r].items.length - 1)
      camera.position.set((x0 + x1) / 2 + 4, 6, z + Math.abs(x1 - x0) * 0.9 + 6)
      controls.target.set((x0 + x1) / 2, 0.8, z)
    }
  }
  const all = {
    set: (input: any) => {
      for (const { v } of vehicles) v.set(input)
      for (const { v } of rows.flat()) v.set(input)
      const st = input?.states
      if (st) {
        if (st.wetness !== undefined) galleryWeather.wetness.value = st.wetness
        if (st.snow !== undefined) galleryWeather.snow.value = st.snow
        if (st.burn !== undefined) galleryWeather.burn.value = st.burn
        if (st.damage !== undefined) galleryWeather.damage.value = st.damage
      }
    }
  }
  const ui = { turntable: !rowName, night: 0 }
  const classes: PanelClass[] = [
    classOf('exhaust (smoke scene)', exhaust, structuredClone(exhaust.settings) as Record<string, any>, {
      ranges: {
        capacity: [1000, 50000, 100],
        maxDistance: [50, 2000, 10],
        maxVents: [8, 1024, 1],
        temperature: [-30, 40, 0.5],
        humidity: [0, 1],
        intensity: [0, 4],
        wind: [-10, 10, 0.1],
        life: [0.5, 15, 0.1],
        rate: [0, 200, 1],
        size: [0.05, 4],
        opacity: [0, 1],
        tint: [0, 1],
        heat: [0, 3],
        speed: [0, 20, 0.1]
      },
      arrays: true
    }),
    classOf('all vehicles', all, shared, {
      ranges: {
        speed: [0, 30],
        lights: [0, 1],
        crumple: [0, 0.5],
        period: [20, 300, 1],
        seed: [1, 100, 1],
        wetness: [0, 1],
        snow: [0, 1],
        burn: [0, 1],
        damage: [0, 1],
        heat: [0, 1]
      }
    }),
    ...VEHICLE_TYPES.map((type, i) => {
      const defs = VEHICLE_KINDS[type].params
      const ranges: Ranges = Object.fromEntries(
        Object.entries(defs).flatMap(([k, d]) =>
          d.type === 'number' ? [[k, [d.min, d.max, d.step ?? 0.01] as [number, number, number]]] : []
        )
      )
      const choices = Object.fromEntries(
        Object.entries(defs).flatMap(([k, d]) => (d.type === 'choice' ? [[k, d.options]] : []))
      )
      return {
        name: type,
        target: { ...defaultParams(type), tint: '' },
        onChange: (path: string[], value: unknown) =>
          void vehicles[i].v.set(path[0] === 'tint' ? { tint: String(value) } : { params: patch(path, value) as any }),
        ranges,
        choices
      } satisfies PanelClass
    })
  ]
  const gui = createPanel([{ name: 'threejs-vehicles', classes }], { title: 'threejs-vehicles' })
  const sandbox = gui.addFolder('sandbox')
  sandbox.add(ui, 'turntable')
  sandbox.add(ui, 'night', 0, 1, 0.01).onChange((n: number) => {
    setNight(n)
    all.set({ lights: n })
    junction.set({ lights: n })
    field.set({ lights: n })
    smoke.set({ lights: n })
  })
  const goto = { row: GALLERY_ROWS.some((r) => r.name === rowName) ? rowName! : GALLERY_ROWS[0].name, exhibit: 0 }
  const jump = () =>
    focus(
      GALLERY_ROWS.findIndex((r) => r.name === goto.row),
      Math.min(goto.exhibit, GALLERY_ROWS.find((r) => r.name === goto.row)!.items.length - 1)
    )
  sandbox
    .add(
      goto,
      'row',
      GALLERY_ROWS.map((r) => r.name)
    )
    .onChange(jump)
  sandbox.add(goto, 'exhibit', 0, 7, 1).onChange(jump)
  Object.assign(window, {
    vehicles,
    rows,
    junction,
    field,
    prints,
    smoke,
    exhaust,
    scene,
    camera,
    controls,
    focus,
    all
  })
  let last = performance.now()
  renderer.setAnimationLoop(() => {
    const now = performance.now(),
      dt = Math.min(0.1, (now - last) / 1000)
    last = now
    controls.update()
    for (const { v, pivot } of vehicles) {
      if (ui.turntable) pivot.rotation.y += dt * 0.3
      v.update(dt)
    }
    for (const { v } of rows.flat()) v.update(dt)
    junction.update(dt)
    field.update(dt)
    prints.update()
    showPrints()
    pullAway(smoke)
    smoke.update(dt)
    exhaust.update(renderer, dt, camera)
    renderer.render(scene, camera)
    tickFps()
    hud.textContent = `${fps.toFixed(0)} fps · ${VEHICLE_TYPES.length} vehicle types · real-scale land bays, scale-model plinths & rows\nstudio tarmac apron · one InstancedMesh per part, shared material`
  })
}

async function liveScene() {
  const SHORE = 350
  const SEA_LEVEL = -1.0
  const X0 = -820,
    Z0 = -260,
    N = 7,
    S = 75
  const pad: [number, number, number] = [-200, 0, 700]

  // Shared weathering state look & uniforms across terrain, roads, buildings and vehicles.
  const look = new StateLook()
  const groundWeather = createMaterialStateUniforms()

  // Physically based Sky (dome, sun/moon discs, stars, clouds) with top-level IBL & fog control.
  const sky = await Sky.create({
    renderer,
    scene,
    camera,
    clock: { date: '2026-06-21T14:30:00Z', paused: true },
    lighting: {
      sunIntensity: 0,
      moonIntensity: 0,
      nightAmbient: 0,
      shadows: false,
      environment: false,
      fog: false,
      autoExposure: false
    }
  })
  sky.setTimeOfDay(14.5)
  sky.update(0)

  skyEnvironment(renderer, scene, 0.85)
  scene.fog = new THREE.FogExp2(dayFog.getHex(), 0.00018)

  // --- Weathered coastal terrain: flat under town/rail/pad, rolling inland, sloping beach into Ocean.
  const terrainHeight = (x: number, z: number) => {
    // Keep town, car park, railway oval and rocket pad strictly level at y = 0.
    const inTown = x > -1040 && x < -160 && z > -390 && z < 320
    const nearPad = Math.hypot(x - pad[0], z - pad[2]) < 68
    const shoreDrop = Math.max(0, Math.min(1, (x - (SHORE - 20)) / 95))
    const beach = shoreDrop * shoreDrop * (3 - 2 * shoreDrop) * -5.5
    if (shoreDrop > 0) return beach
    if (inTown || nearPad) return 0
    const fadeTown = Math.min(1, Math.max(0, (Math.max(-1040 - x, x + 160, -390 - z, z - 320) || 0) / 140))
    const fadePad = Math.min(1, Math.max(0, (Math.hypot(x - pad[0], z - pad[2]) - 68) / 100))
    const fadeShore = Math.min(1, Math.max(0, (SHORE - 20 - x) / 120))
    const hills =
      (Math.sin(x * 0.0028) * Math.cos(z * 0.0024) * 7 + Math.sin(x * 0.007 + z * 0.005) * 2.5 + 3.5) *
      fadeTown *
      fadePad *
      fadeShore
    return Math.max(0, hills)
  }
  const terrain = coastalTerrain(terrainHeight, SHORE, pad, [X0 - 60, Z0 + 120], groundWeather, look)
  scene.add(terrain)

  // Shared wave spectrum synced between threejs-water Ocean and threejs-vehicles Fleet.
  const waves: WaveOptions = {
    count: 8,
    seed: 3,
    amplitude: 0.45,
    wavelength: [3, 45],
    direction: [1, 0.4],
    spread: 0.6,
    choppiness: 0.5,
    speed: 1
  }
  const ocean = await Ocean.create({
    camera,
    renderer,
    sun,
    seaLevel: SEA_LEVEL,
    waves,
    range: 20000,
    whitecaps: 0.35,
    environment: scene.environment
  })
  scene.add(ocean.object)

  // Town: a 7 x 7 RoadGraph with non-overlapping RoadSurface intersections & sidewalks.
  const graph = new RoadGraph(70)
  const ids: number[] = []
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) ids.push(graph.addNode(X0 + i * S + (j % 2) * 6, Z0 + j * S + (i % 3) * 4))
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const main = i === 3 || j === 3
      if (i < N - 1) graph.addEdge(ids[j * N + i], ids[j * N + i + 1], main ? 'primary' : 'minor', main ? 12 : 8, 2)
      if (j < N - 1) graph.addEdge(ids[j * N + i], ids[(j + 1) * N + i], main ? 'primary' : 'minor', main ? 12 : 8, 2)
    }
  const roadSurface = new RoadSurface(
    { wear: 0.45, cracks: 0.35, patches: 0.3 },
    {
      halfWidth: attribute('roadData', 'vec4').x,
      lanes: attribute('roadData', 'vec4').y,
      centreLine: attribute('roadData', 'vec4').z,
      states: {
        wetness: groundWeather.wetness,
        snow: groundWeather.snow,
        burn: groundWeather.burn,
        damage: groundWeather.damage
      },
      look
    }
  )
  scene.add(roadMesh(graph, roadSurface))

  const buildingNight = uniform(0)
  scene.add(blocks(X0, Z0, S, N, buildingNight, groundWeather, look))

  // Paved car park & launchpad concrete aprons so vehicles stand on real tarmac/concrete.
  const apronMat = new THREE.MeshStandardNodeMaterial({ color: '#3b3e42', roughness: 0.9 })
  applyMaterialStatesTo(
    apronMat,
    {
      wetness: groundWeather.wetness,
      snow: groundWeather.snow,
      burn: groundWeather.burn,
      damage: groundWeather.damage
    },
    { look }
  )
  const carParkPad = new THREE.Mesh(new THREE.PlaneGeometry(58, 24).rotateX(-Math.PI / 2), apronMat)
  carParkPad.position.set(X0 - 38, 0.02, Z0 + 120)
  carParkPad.receiveShadow = true
  const launchApron = new THREE.Mesh(new THREE.CircleGeometry(46, 48).rotateX(-Math.PI / 2), apronMat)
  launchApron.position.set(pad[0], 0.02, pad[2])
  launchApron.receiveShadow = true
  scene.add(carParkPad, launchApron)

  // Railway: an oval round the town.
  const rail = circlePoints([X0 + (S * (N - 1)) / 2, 0.4, Z0 + (S * (N - 1)) / 2], 1, 64).map(([x, y, z]) => {
    const cx = X0 + (S * (N - 1)) / 2,
      cz = Z0 + (S * (N - 1)) / 2
    return [cx + (x - cx) * 420, y, cz + (z - cz) * 330] as [number, number, number]
  })
  scene.add(railMesh(rail))

  // Collision-avoiding ambient Traffic on the town road network.
  const traffic = new Traffic(
    {
      seed: 1,
      max: Number(params.get('cars') ?? 140),
      innerRadius: 5,
      outerRadius: 1000,
      spawnRate: 180,
      population: 0.85,
      parked: 0.12
    },
    { roads: graph, height: () => 0.05, look }
  )
  // Warm up traffic off-camera so town streets begin populated and spaced out without collisions.
  const warmupCam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 3000)
  warmupCam.position.set(X0 - 450, 60, Z0 - 450)
  warmupCam.lookAt(X0 - 950, 20, Z0 - 950)
  for (let i = 0; i < 120; i++) traffic.update(1 / 30, warmupCam)
  traffic.set({ innerRadius: 50, outerRadius: 4500, spawnRate: 35 })
  scene.add(traffic.object)

  // Named group indices for rail, sea, air, space and parked cars in the non-road Fleet.
  const TRAIN_GROUP = 0
  const CARRIER_GROUP = 5
  const ROCKET_GROUP = 10
  const groups: FleetGroup[] = [
    { type: 'train', count: 1, params: { wagons: 8, cargo: 'mixed' }, route: { kind: 'path', points: rail } },
    { type: 'fishing-boat', count: 5, route: { kind: 'circle', center: [SHORE + 260, SEA_LEVEL, -300], radius: 170 } },
    {
      type: 'speedboat',
      count: 6,
      route: { kind: 'circle', center: [SHORE + 420, SEA_LEVEL, 150], radius: 260, clockwise: true }
    },
    {
      type: 'hovercraft',
      count: 2,
      route: {
        kind: 'path',
        points: [
          [SHORE + 60, SEA_LEVEL, -900],
          [SHORE + 60, SEA_LEVEL, 900]
        ],
        closed: false
      }
    },
    { type: 'cruise-liner', count: 1, route: { kind: 'circle', center: [SHORE + 1900, SEA_LEVEL, -400], radius: 900 } },
    {
      type: 'aircraft-carrier',
      count: 1,
      route: { kind: 'circle', center: [SHORE + 2400, SEA_LEVEL, 1400], radius: 1300, clockwise: true }
    },
    { type: 'fighter-jet', count: 6, route: { kind: 'host', group: CARRIER_GROUP } },
    { type: 'airplane', count: 3, route: { kind: 'circle', center: [0, 650, 0], radius: 2600 } },
    {
      type: 'airplane',
      count: 2,
      params: { style: 'light' },
      route: { kind: 'circle', center: [-500, 220, 200], radius: 700, clockwise: true }
    },
    { type: 'fighter-jet', count: 3, route: { kind: 'circle', center: [1500, 420, 500], radius: 1300 } },
    {
      type: 'rocket',
      count: 1,
      route: { kind: 'pad', position: pad, heading: Math.PI / 2, period: 90, delay: 4, countdown: 8 }
    },
    // A car park west of town: parked cars collect snow that moving traffic sheds.
    {
      type: 'car',
      count: 14,
      variants: 6,
      speed: [0, 0],
      route: { kind: 'static', position: [X0 - 60, 0.05, Z0 + 120], heading: Math.PI / 2, spacing: 3.4 }
    }
  ]
  const fleet = new Fleet(
    {
      seed: 1,
      groups,
      waves,
      rocket: { accel: 6, turn: 3500, separation: [28, 55], fallTime: 35 }
    },
    { roads: graph, height: () => 0.05, look }
  )
  scene.add(fleet.object)

  // GPU particle exhaust for both road traffic and trains/ships.
  const trafficExhaust = new VehicleExhaust(traffic.fleet, {
    temperature: 6,
    humidity: 0.72,
    maxVents: 192,
    maxDistance: 450
  })
  const fleetExhaust = new VehicleExhaust(fleet, {
    temperature: 6,
    humidity: 0.72,
    maxVents: 64,
    maxDistance: 700
  })

  // Shadows around the town.
  renderer.shadowMap.enabled = true
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -600, right: 600, top: 600, bottom: -600, near: 10, far: 2000 })
  sun.position.set(-400, 700, 300)
  sun.target.position.set(-600, 0, 0)

  // Weather toggles: rain and snow exposure, a wildfire across the main street, a storm-damage zone.
  const ui = {
    view: 'town',
    rain: false,
    snowfall: false,
    wildfire: false,
    storm: false,
    night: 0,
    wet: false,
    snowy: false,
    burnt: false,
    damaged: false,
    onFire: false
  }
  const fireAt = [X0 + S * 3, Z0 + S * 3.5] as const
  const fireMarker = new THREE.Mesh(
    new THREE.CircleGeometry(45, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicNodeMaterial({ color: '#2a160c', transparent: true, opacity: 0.6, depthWrite: false })
  )
  fireMarker.position.set(fireAt[0], 0.12, fireAt[1])
  fireMarker.visible = false
  scene.add(fireMarker)
  const stormAt = [X0 + S * 5, Z0 + S * 1] as const
  const env: FleetEnvironment = {}
  const syncEnv = () => {
    env.fire = ui.wildfire ? { heatAt: (x, z) => (Math.hypot(x - fireAt[0], z - fireAt[1]) < 45 ? 1 : 0) } : undefined
    env.field = ui.storm
      ? {
          sample: (x, z) => ({
            wetness: 0,
            snow: 0,
            burn: 0,
            damage: Math.hypot(x - stormAt[0], z - stormAt[1]) < 80 ? 0.85 : 0
          })
        }
      : undefined
    fireMarker.visible = ui.wildfire
    const exposure = { rain: ui.rain ? 1 : 0, snowfall: ui.snowfall ? 1 : 0 }
    fleet.set({ exposure })
    traffic.fleet.set({ exposure })
  }
  const setStates = () => {
    const states = {
      wetness: ui.wet ? 1 : 0,
      snow: ui.snowy ? 0.9 : 0,
      burn: ui.burnt ? 0.8 : 0,
      damage: ui.damaged ? 0.7 : 0,
      heat: ui.onFire ? 1 : 0
    }
    fleet.set({ states })
    traffic.fleet.set({ states })
    groundWeather.wetness.value = states.wetness
    groundWeather.snow.value = states.snow
    groundWeather.burn.value = states.burn
    groundWeather.damage.value = states.damage
  }

  nightHook = (n: number) => {
    sky.setTimeOfDay(14.5 + n * 8.5)
    sky.update(0)
    buildingNight.value = n
    ocean.set({
      skyColor: new THREE.Color('#6e9fd6').lerp(new THREE.Color('#0a1528'), n).getStyle(),
      horizonColor: new THREE.Color('#cfe0ee').lerp(new THREE.Color('#13223b'), n).getStyle(),
      scatterColor: new THREE.Color('#0b3247').lerp(new THREE.Color('#030d18'), n).getStyle(),
      environmentIntensity: 1 - 0.72 * n
    })
  }
  setNight(0)

  // Views: [camera offset from target, target, vehicle to follow (group) or none].
  const views: Record<string, [number[], number[], number?]> = {
    town: [
      [90, 90, 160],
      [X0 + S * 3, 0, Z0 + S * 4]
    ],
    'car park': [
      [-14, 9, 26],
      [X0 - 60, 0, Z0 + 100]
    ],
    harbour: [
      [-420, 140, -380],
      [SHORE + 300, SEA_LEVEL, -150]
    ],
    carrier: [[-260, 120, 240], [0, 0, 0], CARRIER_GROUP],
    train: [[-40, 25, 50], [0, 0, 0], TRAIN_GROUP],
    'launch pad': [[-220, 10, 200], [0, 0, 0], ROCKET_GROUP],
    sky: [
      [-1200, -300, 1800],
      [0, 600, 0]
    ]
  }
  let follow = -1
  const target = () => {
    const [, t, g] = views[ui.view]
    if (g === undefined) return new THREE.Vector3(t[0], t[1], t[2])
    const v = fleet.sim.vehiclesOf(g)[0],
      p = fleet.sim.pose
    return new THREE.Vector3(p[v * 8], p[v * 8 + 1], p[v * 8 + 2])
  }
  const goTo = (name: string) => {
    ui.view = name
    const [o, , g] = views[name]
    follow = g ?? -1
    controls.target.copy(target())
    camera.position.copy(controls.target).add(new THREE.Vector3(o[0], o[1], o[2]))
  }
  goTo('town')

  const fleetSync = {
    set(input: Record<string, unknown>) {
      fleet.set(input)
      traffic.fleet.set(input)
    }
  }
  const fleetOptions = structuredClone(fleet.settings) as Record<string, any>
  const gui = createPanel(
    [
      {
        name: 'threejs-vehicles',
        classes: [
          classOf('Fleet', fleetSync, fleetOptions, {
            skip: ['groups', 'waves', 'separation', 'seed'],
            ranges: {
              timeScale: [0, 5],
              lights: [0, 1],
              crumple: [0, 0.5],
              tilt: [0, 1],
              wetness: [0, 1],
              snow: [0, 1],
              burn: [0, 1],
              damage: [0, 1],
              heat: [0, 1],
              rain: [0, 1],
              snowfall: [0, 1],
              budget: [10, 2000, 1],
              accel: [2, 20],
              turn: [500, 20000, 100]
            }
          })
        ]
      }
    ],
    { title: 'threejs-vehicles' }
  )
  const sandbox = gui.addFolder('sandbox')
  sandbox.add(ui, 'view', Object.keys(views)).onChange(goTo)
  const weather = sandbox.addFolder('weather (exposure)')
  weather.add(ui, 'rain').onChange(syncEnv)
  weather.add(ui, 'snowfall').name('snowfall (moving vehicles shed it)').onChange(syncEnv)
  weather.add(ui, 'wildfire').name('wildfire on the main street').onChange(syncEnv)
  weather.add(ui, 'storm').name('storm damage zone').onChange(syncEnv)
  sandbox.add(ui, 'night', 0, 1, 0.01).onChange((n: number) => {
    setNight(n)
    fleet.set({ lights: n })
    traffic.fleet.set({ lights: n })
  })
  const states = sandbox.addFolder('states (every vehicle)')
  for (const k of ['wet', 'snowy', 'burnt', 'damaged', 'onFire'] as const) states.add(ui, k).onChange(setStates)
  let ignited = 0
  sandbox
    .add({ ignite: () => traffic.fleet.ignite((++ignited * 7919) % Math.max(1, traffic.fleet.count)) }, 'ignite')
    .name('set a vehicle on fire')
  Object.assign(window, {
    fleet,
    traffic,
    sky,
    ocean,
    trafficExhaust,
    fleetExhaust,
    graph,
    scene,
    camera,
    goTo,
    ui,
    syncEnv,
    setStates,
    setNight
  }) // for the console

  let last = performance.now()
  renderer.setAnimationLoop(() => {
    const now = performance.now(),
      dt = Math.min(0.1, (now - last) / 1000)
    last = now

    // Sync unified ground/road/building weather with exposure toggles.
    const wetTarget = ui.wet || ui.rain ? 1 : 0
    const snowTarget = ui.snowy ? 0.9 : ui.snowfall ? 1 : 0
    const gWet = groundWeather.wetness.value
    groundWeather.wetness.value =
      wetTarget > gWet ? gWet + (wetTarget - gWet) * (1 - Math.exp(-0.4 * dt)) : Math.max(wetTarget, gWet - dt / 120)
    const gSnow = groundWeather.snow.value
    groundWeather.snow.value =
      snowTarget > gSnow
        ? gSnow + (snowTarget - gSnow) * (1 - Math.exp(-(1 / 40) * dt))
        : Math.max(snowTarget, gSnow - dt / 180)

    traffic.update(dt, camera, env)
    fleet.update(dt, env)
    ocean.time = fleet.sim.time
    ocean.update(0)
    sky.update(dt)
    if (follow >= 0) {
      // Keep the followed vehicle centred: move camera and target with it.
      const t = target(),
        d = t.clone().sub(controls.target)
      controls.target.add(d)
      camera.position.add(d)
    }
    controls.update()
    trafficExhaust.update(renderer, dt, camera)
    fleetExhaust.update(renderer, dt, camera)
    renderer.render(scene, camera)
    tickFps()
    let burning = 0
    for (let i = 0; i < fleet.count; i++) if (fleet.sim.heat[i] > 0) burning++
    for (let i = 0; i < traffic.fleet.count; i++) if (traffic.fleet.sim.heat[i] > 0) burning++
    const rv = fleet.sim.vehiclesOf(ROCKET_GROUP)[0]
    const r = fleet.sim.flightTime[rv]
    const totalVehicles = traffic.count + fleet.count
    const totalDrawCalls = traffic.fleet.drawCalls + fleet.drawCalls
    hud.textContent = `${fps.toFixed(0)} fps · ${totalVehicles} vehicles · ${totalDrawCalls} draw calls
rocket: ${r < 0 ? `T−${(-r).toFixed(0)} s` : `T+${r.toFixed(0)} s, stage ${fleet.sim.activeStage(rv) + 1}`} · burning: ${burning}`
  })
}

/** Subdivided coastal terrain mesh with TSL procedural grass, loam, beach sand, gravel and unified weathering. */
function coastalTerrain(
  heightAt: (x: number, z: number) => number,
  shoreX: number,
  pad: [number, number, number],
  carPark: [number, number],
  weather: MaterialStateUniforms,
  look: StateLook
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(4200, 4200, 140, 140).rotateX(-Math.PI / 2).translate(-1650, 0, 0)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getZ(i)
    pos.setY(i, heightAt(x, z))
  }
  geo.computeVertexNormals()

  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.94 })
  const p = positionWorld
  const macro = mx_noise_float(p.mul(0.012)).mul(0.5).add(0.5)
  const med = mx_noise_float(p.mul(0.08)).mul(0.5).add(0.5)
  const fine = mx_noise_float(p.mul(0.65)).mul(0.5).add(0.5)

  const meadow = mix(vec3(0.18, 0.31, 0.11), vec3(0.32, 0.42, 0.16), macro)
  const soil = vec3(0.32, 0.25, 0.16)
  const grass = mix(meadow, soil, smoothstep(0.58, 0.88, med).mul(0.38)).mul(fine.mul(0.24).add(0.88))

  // Coastal sand band approaching SHORE & below y = 0.7 m.
  const sandZone = smoothstep(shoreX - 38, shoreX - 4, p.x.add(med.mul(10)))
  const sand = vec3(0.69, 0.61, 0.43).mul(fine.mul(0.16).add(0.92))
  let col = mix(grass, sand, sandZone)

  // Subtle compacted gravel/soil pad around the launch complex and car park.
  const dPad = positionWorld.xz.distance(vec2(pad[0], pad[2]))
  const dPark = positionWorld.xz.distance(vec2(carPark[0], carPark[1]))
  const urbanGravel = max(smoothstep(75, 42, dPad), smoothstep(65, 35, dPark))
  col = mix(col, vec3(0.34, 0.33, 0.31).mul(fine.mul(0.2).add(0.9)), urbanGravel.mul(0.65))

  mat.colorNode = col
  mat.roughnessNode = mix(float(0.94), float(0.86), sandZone)
  applyMaterialStatesTo(
    mat,
    { wetness: weather.wetness, snow: weather.snow, burn: weather.burn, damage: weather.damage },
    { look }
  )
  const mesh = new THREE.Mesh(geo, mat)
  mesh.receiveShadow = true
  return mesh
}

/**
 * Non-overlapping road surfaces of a RoadGraph as one merged mesh: edges are trimmed clear of
 * intersections (`ta`/`tb`) so carriageway quads never overlap at `y = 0.03`, convex junction polygons
 * fill each intersection flush edge-to-edge, and raised sidewalks + curbs frame every street.
 */
function roadMesh(graph: RoadGraph, roadSurface: RoadSurface): THREE.Mesh {
  const pos: number[] = []
  const uvs: number[] = []
  const parts: number[] = []
  const data: number[] = [] // (halfWidth, lanes, centreLineCode, 0)
  const idx: number[] = []

  const sw = 2.0
  const kerbH = 0.12
  const baseY = 0.03

  // Compute junction trim radius at every node with >= 2 edges.
  const trim = new Float64Array(graph.nodes.length)
  for (let ni = 0; ni < graph.nodes.length; ni++) {
    const n = graph.nodes[ni]
    if (n.edges.length < 2) continue
    let r = 0
    for (const ei of n.edges) r = Math.max(r, graph.edges[ei].width / 2 + sw)
    trim[ni] = r
  }

  const pushVert = (
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    part: number,
    hw: number,
    lanes: number,
    centre: number
  ) => {
    const id = pos.length / 3
    pos.push(x, y, z)
    uvs.push(u, v)
    parts.push(part)
    data.push(hw, lanes, centre, 0)
    return id
  }

  const pushQuad = (
    p0: [number, number, number, number, number],
    p1: [number, number, number, number, number],
    p2: [number, number, number, number, number],
    p3: [number, number, number, number, number],
    part: number,
    hw: number,
    lanes: number,
    centre: number
  ) => {
    const a = pushVert(...p0, part, hw, lanes, centre)
    const b = pushVert(...p1, part, hw, lanes, centre)
    const c = pushVert(...p2, part, hw, lanes, centre)
    const d = pushVert(...p3, part, hw, lanes, centre)
    idx.push(a, b, c, a, c, d)
  }

  for (const e of graph.edges) {
    const a = graph.nodes[e.a],
      b = graph.nodes[e.b]
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
    const ta = trim[e.a],
      tb = trim[e.b]
    if (ta + tb >= len - 0.5) continue
    const ux = (b.x - a.x) / len,
      uz = (b.z - a.z) / len
    const lx = -uz,
      lz = ux
    const hw = e.width / 2
    const lanes = e.width >= 11 ? 2 : 1
    const centre = e.width >= 11 ? 3 : 1 // double yellow vs dashed yellow
    const ax = a.x + ux * ta,
      az = a.z + uz * ta
    const bx = b.x - ux * tb,
      bz = b.z - uz * tb
    const segLen = len - ta - tb

    // Carriageway (non-overlapping between ta and len - tb).
    pushQuad(
      [ax - lx * hw, baseY, az - lz * hw, -hw, 0],
      [ax + lx * hw, baseY, az + lz * hw, hw, 0],
      [bx + lx * hw, baseY, bz + lz * hw, hw, segLen],
      [bx - lx * hw, baseY, bz - lz * hw, -hw, segLen],
      ROAD_PART.carriageway,
      hw,
      lanes,
      centre
    )
    // Raised sidewalks & curbs on both sides.
    for (const s of [-1, 1]) {
      const i0 = s * hw,
        i1 = s * (hw + sw)
      // Curb face.
      if (s > 0)
        pushQuad(
          [ax + lx * i0, baseY, az + lz * i0, 0, 0],
          [ax + lx * i0, baseY + kerbH, az + lz * i0, kerbH, 0],
          [bx + lx * i0, baseY + kerbH, bz + lz * i0, kerbH, segLen],
          [bx + lx * i0, baseY, bz + lz * i0, 0, segLen],
          ROAD_PART.curb,
          hw,
          lanes,
          centre
        )
      else
        pushQuad(
          [ax + lx * i0, baseY + kerbH, az + lz * i0, kerbH, 0],
          [ax + lx * i0, baseY, az + lz * i0, 0, 0],
          [bx + lx * i0, baseY, bz + lz * i0, 0, segLen],
          [bx + lx * i0, baseY + kerbH, bz + lz * i0, kerbH, segLen],
          ROAD_PART.curb,
          hw,
          lanes,
          centre
        )
      // Sidewalk top.
      const q0: [number, number, number, number, number] = [ax + lx * i0, baseY + kerbH, az + lz * i0, i0, 0]
      const q1: [number, number, number, number, number] = [ax + lx * i1, baseY + kerbH, az + lz * i1, i1, 0]
      const q2: [number, number, number, number, number] = [bx + lx * i1, baseY + kerbH, bz + lz * i1, i1, segLen]
      const q3: [number, number, number, number, number] = [bx + lx * i0, baseY + kerbH, bz + lz * i0, i0, segLen]
      if (s > 0) pushQuad(q0, q1, q2, q3, ROAD_PART.sidewalk, hw, lanes, centre)
      else pushQuad(q1, q0, q3, q2, ROAD_PART.sidewalk, hw, lanes, centre)
    }
  }

  // Watertight non-overlapping junction polygons at every intersection node.
  for (let ni = 0; ni < graph.nodes.length; ni++) {
    const r = trim[ni]
    if (r <= 0) continue
    const n = graph.nodes[ni]
    let maxHw = 4
    const corners: { x: number; z: number; ang: number }[] = []
    for (const ei of n.edges) {
      const e = graph.edges[ei]
      const other = graph.nodes[e.a === ni ? e.b : e.a]
      const l = Math.hypot(other.x - n.x, other.z - n.z) || 1
      const ux = (other.x - n.x) / l,
        uz = (other.z - n.z) / l
      const lx = -uz,
        lz = ux
      const hw = e.width / 2
      maxHw = Math.max(maxHw, hw)
      for (const s of [-1, 1]) {
        const cx = n.x + ux * r + lx * (s * hw),
          cz = n.z + uz * r + lz * (s * hw)
        corners.push({ x: cx, z: cz, ang: Math.atan2(cz - n.z, cx - n.x) })
      }
    }
    corners.sort((p, q) => p.ang - q.ang)
    const cId = pushVert(n.x, baseY, n.z, 0, 0, ROAD_PART.junction, maxHw, 1, 0)
    const ring = corners.map((c) => pushVert(c.x, baseY, c.z, c.x - n.x, c.z - n.z, ROAD_PART.junction, maxHw, 1, 0))
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k],
        b = ring[(k + 1) % ring.length]
      // Triangle (cId, b, a) winds counter-clockwise looking down from +Y.
      idx.push(cId, b, a)
    }
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  g.setAttribute('roadPart', new THREE.Float32BufferAttribute(parts, 1))
  g.setAttribute('roadData', new THREE.Float32BufferAttribute(data, 4))
  g.setIndex(idx)
  g.computeVertexNormals()
  const m = new THREE.Mesh(g, roadSurface.material)
  m.receiveShadow = true
  return m
}

/** Windowed, weathered city buildings with procedural facades, night-lit windows and rooftop penthouses. */
function blocks(
  x0: number,
  z0: number,
  s: number,
  n: number,
  nightUniform: THREE.UniformNode<'float', number>,
  weather: MaterialStateUniforms,
  look: StateLook
): THREE.Group {
  const count = (n - 1) * (n - 1) * 4
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const bSize = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  const bTint = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  box.setAttribute('bldgSize', bSize)
  box.setAttribute('bldgTint', bTint)

  const szAttr = attribute('bldgSize', 'vec4')
  const tintAttr = attribute('bldgTint', 'vec3')
  const isRoof = smoothstep(0.5, 0.85, normalLocal.y)
  const wallX = max(
    abs(normalLocal.z).mul(positionLocal.x.mul(szAttr.x)),
    abs(normalLocal.x).mul(positionLocal.z.mul(szAttr.z))
  )
  const wallY = positionLocal.y.mul(szAttr.y)
  const bayW = float(3.2)
  const floorH = float(3.3)
  const bayIdx = floor(wallX.div(bayW))
  const floorIdx = floor(wallY.div(floorH))
  const fu = abs(fract(wallX.div(bayW)).sub(0.5)).mul(bayW)
  const fv = fract(wallY.div(floorH)).mul(floorH)
  const inFloor = step(0.4, floorIdx).mul(step(wallY, szAttr.y.sub(0.8)))
  const winMask = step(fu, 0.85).mul(step(0.85, fv)).mul(step(fv, 2.55)).mul(inFloor)
  const frameMask = step(fu, 0.98).mul(step(0.75, fv)).mul(step(fv, 2.65)).mul(inFloor).sub(winMask).max(0)

  const winSeed = hash(bayIdx.add(1024).mul(131).add(floorIdx.mul(37)).add(szAttr.w.mul(19)))
  const lit = step(0.48, winSeed).mul(winMask).mul(nightUniform)
  const brick = mx_noise_float(vec3(wallX.mul(1.8), wallY.mul(4.5), szAttr.w)).mul(0.06)
  const wallCol = tintAttr.mul(float(1).add(brick))
  const glassCol = vec3(0.14, 0.21, 0.28)
  const roofCol = vec3(0.24, 0.25, 0.27).add(mx_noise_float(positionWorld.mul(0.35)).mul(0.04))

  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 })
  let col = mix(wallCol, vec3(0.78, 0.76, 0.72), frameMask)
  col = mix(col, glassCol, winMask)
  col = mix(col, roofCol, isRoof)
  mat.colorNode = col
  mat.roughnessNode = mix(mix(float(0.84), float(0.07), winMask), float(0.92), isRoof)
  mat.metalnessNode = mix(float(0.04), float(0.25), winMask)
  mat.emissiveNode = vec3(1.0, 0.82, 0.5).mul(lit).mul(2.4)
  applyMaterialStatesTo(
    mat,
    { wetness: weather.wetness, snow: weather.snow, burn: weather.burn, damage: weather.damage },
    { look }
  )

  const mesh = new THREE.InstancedMesh(box, mat, count)
  const roofBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const roofMat = new THREE.MeshStandardNodeMaterial({ color: '#585c62', roughness: 0.85 })
  applyMaterialStatesTo(
    roofMat,
    { wetness: weather.wetness, snow: weather.snow, burn: weather.burn, damage: weather.damage },
    { look }
  )
  const penthouses = new THREE.InstancedMesh(roofBox, roofMat, count)

  const palettes = [
    new THREE.Color('#9c5b48'),
    new THREE.Color('#c8bfb0'),
    new THREE.Color('#777c84'),
    new THREE.Color('#cfc3ac'),
    new THREE.Color('#5c6e7f'),
    new THREE.Color('#a6785e')
  ]
  const m = new THREE.Matrix4()
  let k = 0
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++)
      for (let q = 0; q < 4; q++) {
        const seed = i * 17 + j * 31 + q * 7
        const h = 6.8 + ((i * 7 + j * 13 + q * 5) % 9) * (i === 3 || j === 3 ? 2.4 : 1.15)
        const w = s * (0.27 + (seed % 5) * 0.015),
          d = s * (0.27 + ((seed + 2) % 5) * 0.015)
        const cx = x0 + (i + 0.5) * s + ((q % 2) - 0.5) * s * 0.42,
          cz = z0 + (j + 0.5) * s + (Math.floor(q / 2) - 0.5) * s * 0.42
        mesh.setMatrixAt(k, m.makeScale(w, h, d).setPosition(cx, 0, cz))
        bSize.setXYZW(k, w, h, d, seed)
        const pc = palettes[seed % palettes.length]
        bTint.setXYZ(k, pc.r, pc.g, pc.b)
        const ph = 1.4 + (seed % 3) * 0.8
        penthouses.setMatrixAt(k, m.makeScale(w * 0.36, ph, d * 0.36).setPosition(cx, h, cz))
        k++
      }
  mesh.castShadow = mesh.receiveShadow = true
  penthouses.castShadow = penthouses.receiveShadow = true
  const group = new THREE.Group()
  group.add(mesh, penthouses)
  return group
}

/** A ballast bed with two rails along a closed loop. */
function railMesh(points: [number, number, number][]): THREE.Group {
  const group = new THREE.Group()
  const strip = (offsets: [number, number][], y: number, color: string) => {
    const pos: number[] = []
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length]
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]),
        nx = -(b[2] - a[2]) / l,
        nz = (b[0] - a[0]) / l
      for (const [o0, o1] of offsets) {
        const q = [
          [a[0] + nx * o0, a[2] + nz * o0],
          [b[0] + nx * o0, b[2] + nz * o0],
          [b[0] + nx * o1, b[2] + nz * o1],
          [a[0] + nx * o1, a[2] + nz * o1]
        ]
        for (const k of [0, 1, 2, 0, 2, 3]) pos.push(q[k][0], y, q[k][1])
      }
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.computeVertexNormals()
    const mesh = new THREE.Mesh(
      g,
      new THREE.MeshStandardNodeMaterial({ color, roughness: 0.8, side: THREE.DoubleSide })
    )
    mesh.receiveShadow = true
    group.add(mesh)
  }
  strip([[-2.2, 2.2]], 0.06, '#6f6a62')
  strip(
    [
      [-0.8, -0.65],
      [0.65, 0.8]
    ],
    0.4,
    '#9a9fa6'
  )
  return group
}
