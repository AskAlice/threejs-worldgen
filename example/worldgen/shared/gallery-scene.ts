import * as THREE from 'three/webgpu'
import { createSample, type World } from 'threejs-biomes'
import { presets as grassPresets, type GrassInput, type PresetName as GrassPresetName } from 'threejs-grass'
import { propAssets } from 'threejs-props'
import { floraAssets, type VegetationOptions, type VegetationSpecies } from 'threejs-trees'
import { vehicleAssets } from 'threejs-vehicles'
import {
  AssetRegistry,
  blenderAssets,
  defaults,
  placeAsset,
  planSpawns,
  type AssetDef,
  type AssetFilter,
  type SpawnPlan
} from 'threejs-worldgen'
import type { DemoSkyOptions, DemoWaterOptions, DemoWorld } from '../../shared/demo-world'
import { createGlobeWorld, globeDrop } from '../../shared/globe'
import { getDemoLoader, type LoaderTask, yieldToMain } from '../../shared/loading'
import { keepAboveGround } from '../../shared/shared'

// Shared by the asset galleries (gallery.ts and gallery-r3f.tsx): every registered asset (props, vehicles and Blender
// assets) in a fuzzy-searchable list, filtered by category, kind and package. Click the ground (or sea) to place the
// selected asset, snapped and seeded; "spawn" scatters the current matches around the view (omitting isolated road
// slabs unless explicitly searched/filtered). "Focus asset" (F) gives an unobstructed eye-level inspection view and
// "Overview" (O) steps back. Coastal Plains & Utah flora grows around the exhibits, masked off their footprints.

export const LIGHT_DISTANCE = 240

/** The world the gallery stands on, and the camera's start over its centre. */
export function createGalleryWorld(seed: number) {
  const world = createGlobeWorld({ seed })
  const surfaceHeight = (x: number, z: number) => Math.max(world.height(x, z), world.options.seaLevel - globeDrop(x, z))
  const h = surfaceHeight(0, 0)
  return {
    world,
    surfaceHeight,
    position: [75, h + 24, -75] as [number, number, number],
    target: [0, h + 6, 0] as [number, number, number]
  }
}

export const GALLERY_OMIT = ['props', 'vehicles', 'trees', 'scatter', 'grass'] as const

export const GALLERY_TERRAIN = {
  buildBudget: 14,
  jobsPerWorker: 8,
  receiveShadow: true,
  castShadow: false,
  keepAlive: 120,
  material: { detail: 1.35, detailScale: 1.4, detailDistance: 260, bump: 1.35 }
}

export const GALLERY_SKY: DemoSkyOptions = {
  elevation: 34,
  azimuth: 225,
  shadowRange: 110,
  shadowDistance: LIGHT_DISTANCE,
  shadowMapSize: 2048,
  clock: { date: '2026-06-21T12:00:00Z', dayLength: 1200, paused: true },
  lighting: {
    autoExposure: true,
    exposureKey: 0.38,
    exposureRange: [0.35, 3.2],
    fogDensity: 0.00022,
    environmentIntensity: 0.62,
    sunIntensity: 3.5
  },
  clouds: { coverage: 0.25 },
  skyFog: true
}

export const GALLERY_WATER: DemoWaterOptions = { ocean: true, rivers: true, riverMaxDistance: 1200 }

/** The orbit controls the gallery drives (three.js's OrbitControls or drei's). */
export interface GalleryControls {
  target: THREE.Vector3
  update(): unknown
  addEventListener(type: 'start', listener: () => void): void
}

export interface PlacedEntry {
  plan: SpawnPlan
  object: THREE.Object3D
  asset: AssetDef
  radius: number
}

/** lil-gui / leva ranges and choices for an asset's JSON parameters. */
export function paramSchema(asset: AssetDef) {
  const ranges: Record<string, [number, number, number?]> = {}
  const choices: Record<string, readonly string[]> = {}
  for (const [key, p] of Object.entries(asset.params)) {
    if (p.type === 'number') ranges[key] = [p.min, p.max, p.step]
    if (p.type === 'choice') choices[key] = p.options
  }
  return { ranges, choices }
}

function horizontalRadius(box: THREE.Box3, asset: AssetDef): number {
  const sx = box.max.x - box.min.x
  const sz = box.max.z - box.min.z
  const measured = Math.hypot(sx, sz) * 0.5
  const minByCat =
    asset.category === 'building' || asset.category === 'structure' ? 6.5 : asset.category === 'vehicle' ? 3.8 : 1.4
  return Math.max(minByCat, Number.isFinite(measured) ? measured : minByCat)
}

/** Ensures solid asset meshes cast and receive crisp shadows while leaving additive FX/wakes unshadowed. */
function enableShadows(object: THREE.Object3D): void {
  object.traverse((node) => {
    if ((node as THREE.Mesh).isMesh && node.name !== 'vehicle-fx' && node.name !== 'vehicle-wakes') {
      node.castShadow = true
      node.receiveShadow = true
    }
  })
}

/** Measures world bounds for an object, falling back to a minimal box at its plan position if empty. */
function measureBox(object: THREE.Object3D, fallback: { x: number; y: number; z: number }): THREE.Box3 {
  object.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(object)
  if (box.isEmpty() || !Number.isFinite(box.min.x)) {
    box.setFromCenterAndSize(new THREE.Vector3(fallback.x, fallback.y + 1, fallback.z), new THREE.Vector3(3, 2, 3))
  }
  return box
}

function boxCorners(box: THREE.Box3): THREE.Vector3[] {
  return [
    new THREE.Vector3(box.min.x, box.min.y, box.min.z),
    new THREE.Vector3(box.min.x, box.min.y, box.max.z),
    new THREE.Vector3(box.min.x, box.max.y, box.min.z),
    new THREE.Vector3(box.min.x, box.max.y, box.max.z),
    new THREE.Vector3(box.max.x, box.min.y, box.min.z),
    new THREE.Vector3(box.max.x, box.min.y, box.max.z),
    new THREE.Vector3(box.max.x, box.max.y, box.min.z),
    new THREE.Vector3(box.max.x, box.max.y, box.max.z)
  ]
}

const probeSize = new THREE.Vector3()
const probeCenter = new THREE.Vector3()
const probeVec = new THREE.Vector3()
const segDelta = new THREE.Vector3()
const segPoint = new THREE.Vector3()
const otherSphere = new THREE.Sphere()
const otherBox = new THREE.Box3()

/** The gallery's state and behaviour, independent of how the page renders it. */
export class Gallery {
  readonly registry = new AssetRegistry().register(
    ...propAssets(),
    ...vehicleAssets(),
    ...blenderAssets(),
    ...floraAssets()
  )
  readonly filter: AssetFilter = {}
  readonly placed: SpawnPlan[] = []
  readonly entries: PlacedEntry[] = []
  selected: AssetDef | undefined
  focused: PlacedEntry | undefined
  overrides: Record<string, unknown> = {}
  /** Called whenever what the panel shows changes (selection, placements, focus). */
  onChange: () => void = () => {}
  /** Called when an asset is selected, after `overrides` is reset to its defaults. */
  onSelect: (asset: AssetDef) => void = () => {}
  /** Rebuilds the flora around the exhibits (set once the flora exists). */
  refreshFloraMask: (() => void) | null = null

  readonly world: World
  readonly camera: THREE.PerspectiveCamera
  readonly hud = document.getElementById('hud') as HTMLDivElement
  private readonly sky
  private shadowRange = 110
  private focusCycle = 0
  private readonly probeCam: THREE.PerspectiveCamera
  // Camera glide state; cancelled immediately if the user grabs the viewport.
  private readonly glide = {
    active: false,
    elapsed: 0,
    duration: 0.35,
    fromPos: new THREE.Vector3(),
    toPos: new THREE.Vector3(),
    fromTarget: new THREE.Vector3(),
    toTarget: new THREE.Vector3()
  }

  constructor(
    readonly env: DemoWorld,
    readonly controls: GalleryControls,
    readonly seed: number,
    readonly surfaceHeight: (x: number, z: number) => number,
    private readonly exhibitsTask?: LoaderTask
  ) {
    this.world = env.world!
    this.sky = env.sky!
    this.camera = env.camera as THREE.PerspectiveCamera
    const camera = this.camera
    this.probeCam = new THREE.PerspectiveCamera(camera.fov, camera.aspect, camera.near, camera.far)
    controls.addEventListener('start', () => {
      this.glide.active = false
    })
  }

  /** Steps shadow frustum extent across three discrete zoom bands with hysteresis so detail shots stay crisp. */
  private syncShadowRange(camDist: number): void {
    const shadowRange = this.shadowRange
    let next = shadowRange
    if (shadowRange === 110 && camDist < 50) next = camDist < 14 ? 24 : 55
    else if (shadowRange === 55) next = camDist > 58 ? 110 : camDist < 14 ? 24 : 55
    else if (shadowRange === 24 && camDist > 18) next = camDist > 58 ? 110 : 55
    if (next === shadowRange) return
    this.shadowRange = next
    this.env.setShadowExtent(next)
    const shadow = this.sky.sun.shadow
    shadow.bias = next <= 24 ? -0.00025 : -0.00035
    shadow.normalBias = next <= 24 ? 0.025 : 0.04
    shadow.radius = next <= 24 ? 1.5 : 2
  }

  private groundSlopeAt(x: number, z: number, step = 2.5): number {
    const world = this.world
    const hx = (world.height(x + step, z) - world.height(x - step, z)) / (2 * step)
    const hz = (world.height(x, z + step) - world.height(x, z - step)) / (2 * step)
    return Math.hypot(hx, hz)
  }

  private addEntry(plan: SpawnPlan, object: THREE.Object3D, asset: AssetDef): PlacedEntry {
    object.position.set(plan.x, plan.y, plan.z)
    object.rotation.y = plan.yaw
    object.updateMatrixWorld(true)
    enableShadows(object)
    this.env.scene.add(object)
    const box = measureBox(object, plan)
    const radius = horizontalRadius(box, asset)
    this.placed.push(plan)
    const entry: PlacedEntry = { plan, object, asset, radius }
    this.entries.push(entry)
    return entry
  }

  /** The HUD text for `found` matching assets. */
  status(found: number): string {
    const backend = this.env.isWebGPU ? 'WebGPU' : 'WebGL2'
    const inspectLabel = this.focused ? ` · inspecting ${this.focused.asset.name}` : ''
    return (
      `${backend} · ${found}/${this.registry.list().length} assets · ${this.placed.length} placed${inspectLabel}` +
      (this.selected
        ? `\n${this.selected.name} selected: click ground to place · F / Focus asset`
        : '\nselect an asset to place · F / Focus asset · O / Overview')
    )
  }

  select(asset: AssetDef): void {
    this.selected = asset
    this.overrides = defaults(asset)
    this.onSelect(asset)
    this.onChange()
  }

  async place(x: number, z: number): Promise<void> {
    const selected = this.selected
    if (!selected) return
    const result = await placeAsset(
      this.registry,
      selected.id,
      this.world,
      this.world.frame,
      x,
      z,
      `${this.seed}:${this.placed.length}`,
      this.overrides
    )
    if (!result) {
      this.hud.textContent = `${selected.name} doesn't fit there: it needs ${selected.placement.surface}`
      return
    }
    this.focused = this.addEntry(result.plan, result.object, selected)
    this.refreshFloraMask?.()
    this.onChange()
  }

  private overlapsExisting(
    x: number,
    z: number,
    candidateRadius: number,
    surface: AssetDef['placement']['surface']
  ): boolean {
    if (surface === 'air') return false
    for (const e of this.entries) {
      if (e.asset.placement.surface === 'air') continue
      const minGap = e.radius + candidateRadius + 4.0
      if (Math.hypot(x - e.plan.x, z - e.plan.z) < minGap) return true
    }
    return false
  }

  /** Scatters the assets matching `query` and the filter around the view. */
  async spawn(query: string): Promise<void> {
    const { registry, filter, entries } = this
    const matches = registry.search(query, 120, filter)
    const allowRoads =
      filter.category === 'road' ||
      /\broad\b/i.test(query) ||
      (query.length > 0 && matches.length > 0 && matches.every((m) => m.asset.category === 'road'))
    const ids = (allowRoads ? matches : matches.filter((m) => m.asset.category !== 'road')).map((m) => m.asset.id)
    if (!ids.length) return
    const targetAdd = entries.length === 0 ? 14 : 6
    const plans = planSpawns(
      registry,
      this.world,
      this.world.frame,
      this.controls.target.x,
      this.controls.target.z,
      105,
      96,
      `${this.seed}:${this.placed.length}:spawn`,
      { ids }
    )
    const demoLoader = getDemoLoader()
    let added = 0
    let sliceStart = performance.now()
    for (const plan of plans) {
      if (added >= targetAdd) break
      const asset = registry.get(plan.id)
      if (!asset) continue
      const isLarge = asset.category === 'building' || asset.category === 'structure'
      const isVehicle = asset.category === 'vehicle'
      if (asset.placement.surface !== 'air') {
        const slope = this.groundSlopeAt(plan.x, plan.z, isLarge ? 4 : 2)
        if (isLarge && slope > 0.16) continue
        if (isVehicle && slope > 0.24) continue
        const estRadius = isLarge ? 10.5 : isVehicle ? 5.5 : 2.2
        if (this.overlapsExisting(plan.x, plan.z, estRadius, asset.placement.surface)) continue
      }
      const object = await registry.create(plan.id, plan.id === this.selected?.id ? this.overrides : {}, plan.seed)
      object.position.set(plan.x, plan.y, plan.z)
      object.rotation.y = plan.yaw
      object.updateMatrixWorld(true)
      const measuredR = horizontalRadius(measureBox(object, plan), asset)
      if (this.overlapsExisting(plan.x, plan.z, measuredR, asset.placement.surface)) continue
      this.addEntry(plan, object, asset)
      added++
      if (demoLoader.visible) {
        this.exhibitsTask?.update(
          Math.min(0.95, added / Math.max(1, targetAdd)),
          `Placing ${asset.id} (${added}/${targetAdd})…`
        )
      }
      if (performance.now() - sliceStart >= 12) {
        await yieldToMain()
        sliceStart = performance.now()
      }
    }
    this.refreshFloraMask?.()
    this.onChange()
  }

  save(): void {
    const seed = this.world.options.seed
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify({ seed, assets: this.placed }, null, 2)], { type: 'application/json' })
    )
    a.download = `worldgen-gallery-${seed}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  clear(): void {
    for (const entry of this.entries) entry.object.removeFromParent()
    this.entries.length = 0
    this.placed.length = 0
    this.focused = undefined
    this.focusCycle = 0
    this.refreshFloraMask?.()
    this.onChange()
  }

  /** Checks that the sightline from camera to target stays clear of hills and other placed assets. */
  private isSightlineClear(
    camPos: THREE.Vector3,
    target: THREE.Vector3,
    ignore?: THREE.Object3D
  ): { terrainClear: boolean; objectClear: boolean } {
    let terrainClear = true
    for (let i = 1; i <= 7; i++) {
      const t = i / 8
      const x = camPos.x + (target.x - camPos.x) * t
      const y = camPos.y + (target.y - camPos.y) * t
      const z = camPos.z + (target.z - camPos.z) * t
      if (y < this.surfaceHeight(x, z) + 0.55) {
        terrainClear = false
        break
      }
    }
    let objectClear = true
    segDelta.subVectors(target, camPos)
    const segLenSq = segDelta.lengthSq()
    if (segLenSq > 1e-4) {
      for (const other of this.entries) {
        if (other.object === ignore || other.asset.placement.surface === 'air') continue
        otherBox.setFromObject(other.object)
        if (otherBox.isEmpty()) continue
        otherBox.getBoundingSphere(otherSphere)
        const proj = segPoint.subVectors(otherSphere.center, camPos).dot(segDelta) / segLenSq
        if (proj <= 0.04 || proj >= 0.92) continue
        segPoint.copy(camPos).addScaledVector(segDelta, proj)
        if (segPoint.distanceTo(otherSphere.center) < otherSphere.radius * 0.88) {
          objectClear = false
          break
        }
      }
    }
    return { terrainClear, objectClear }
  }

  /** Scales camera distance along a view direction until all `points` fit inside NDC `[-limitX, limitX] × [-limitY, limitY]`. */
  private fitPointsCamera(
    points: readonly THREE.Vector3[],
    target: THREE.Vector3,
    dirXZ: THREE.Vector3,
    initialDist: number,
    computeCamY: (dist: number) => number,
    limitX = 0.84,
    limitY = 0.84
  ): THREE.Vector3 {
    const { camera, probeCam } = this
    probeCam.fov = camera.fov
    probeCam.aspect = Math.max(0.5, innerWidth / Math.max(1, innerHeight))
    probeCam.near = camera.near
    probeCam.far = camera.far
    probeCam.updateProjectionMatrix()

    let dist = initialDist
    const camPos = new THREE.Vector3()
    for (let pass = 0; pass < 6; pass++) {
      camPos.set(target.x + dirXZ.x * dist, computeCamY(dist), target.z + dirXZ.z * dist)
      probeCam.position.copy(camPos)
      probeCam.lookAt(target)
      probeCam.updateMatrixWorld()
      probeCam.matrixWorldInverse.copy(probeCam.matrixWorld).invert()

      let worstScale = 0
      for (const pt of points) {
        probeVec.copy(pt).applyMatrix4(probeCam.matrixWorldInverse)
        if (probeVec.z > -0.5) {
          worstScale = Math.max(worstScale, 1.5)
          continue
        }
        probeVec.copy(pt).project(probeCam)
        worstScale = Math.max(worstScale, Math.abs(probeVec.x) / limitX, Math.abs(probeVec.y) / limitY)
      }
      if (worstScale <= 1) break
      dist *= Math.max(1.12, worstScale * 1.06)
    }
    camPos.set(target.x + dirXZ.x * dist, computeCamY(dist), target.z + dirXZ.z * dist)
    return camPos
  }

  private moveCamera(pos: THREE.Vector3, target: THREE.Vector3, instant = false): void {
    const { camera, controls, glide, env } = this
    const jumpDist = camera.position.distanceTo(pos)
    if (instant || jumpDist > 450) {
      glide.active = false
      camera.position.copy(pos)
      controls.target.copy(target)
      controls.update()
      this.syncShadowRange(camera.position.distanceTo(controls.target))
      env.follow(controls.target, 0)
      env.ocean?.update(0)
      env.rivers?.update(0)
      return
    }
    glide.fromPos.copy(camera.position)
    glide.toPos.copy(pos)
    glide.fromTarget.copy(controls.target)
    glide.toTarget.copy(target)
    glide.elapsed = 0
    glide.active = true
  }

  /** Clean default overview framing over the local surface gallery, sized so tall rockets never clip at top. */
  frameOverview(instant = false): void {
    this.focused = undefined
    const { entries, surfaceHeight } = this
    const localSurface = entries.filter(
      (e) => e.asset.placement.surface !== 'air' && Math.hypot(e.plan.x, e.plan.z) < 320
    )
    const pool = localSurface.length ? localSurface : entries.filter((e) => e.asset.placement.surface !== 'air')

    let cx = 0
    let cz = 0
    let maxTop = 12
    const topPoints: THREE.Vector3[] = []
    if (pool.length) {
      cx = pool.reduce((sum, e) => sum + e.plan.x, 0) / pool.length
      cz = pool.reduce((sum, e) => sum + e.plan.z, 0) / pool.length
      const baseY = surfaceHeight(cx, cz)
      maxTop = 0
      for (const e of pool) {
        const box = measureBox(e.object, e.plan)
        maxTop = Math.max(maxTop, box.max.y - baseY)
        if (box.max.y - box.min.y > 10) {
          topPoints.push(
            new THREE.Vector3(box.min.x, box.max.y, box.min.z),
            new THREE.Vector3(box.max.x, box.max.y, box.max.z),
            new THREE.Vector3((box.min.x + box.max.x) * 0.5, box.max.y, (box.min.z + box.max.z) * 0.5)
          )
        }
      }
    }
    const baseY = surfaceHeight(cx, cz)
    const target = new THREE.Vector3(cx, baseY + Math.min(24, Math.max(4, maxTop * 0.32)), cz)
    // Look from East-Northeast across the assets toward the coastal ocean bay and afternoon sun.
    const dirXZ = new THREE.Vector3(0.72, 0, -0.69).normalize()
    const pitchSlope = Math.tan(THREE.MathUtils.degToRad(9.5))
    const startDist = Math.max(82, Math.min(135, 72 + maxTop * 0.95))
    const camPos = this.fitPointsCamera(
      topPoints,
      target,
      dirXZ,
      startDist,
      (d) => Math.max(target.y + d * pitchSlope, surfaceHeight(target.x + dirXZ.x * d, target.z + dirXZ.z * d) + 4.5),
      1.15,
      0.82
    )
    this.moveCamera(camPos, target, instant)
    this.onChange()
  }

  /** Unobstructed eye-level 3/4 inspect camera around one placed asset. */
  private frameAsset(entry: PlacedEntry, instant = false): void {
    this.focused = entry
    const { camera, surfaceHeight } = this
    const box = measureBox(entry.object, entry.plan)
    box.getCenter(probeCenter)
    box.getSize(probeSize)

    const target = new THREE.Vector3(probeCenter.x, box.min.y + probeSize.y * 0.46, probeCenter.z)
    const fovV = THREE.MathUtils.degToRad(camera.fov)
    const tanV = Math.tan(fovV * 0.5)
    const tanH = tanV * Math.max(0.6, innerWidth / Math.max(1, innerHeight))
    const horizR = Math.hypot(probeSize.x, probeSize.z) * 0.5
    const dist = Math.max(3.2, (probeSize.y * 0.72) / tanV, (horizR * 1.35) / Math.min(tanV, tanH))

    const isAir = entry.asset.placement.surface === 'air'
    const eyeOffset = isAir
      ? probeSize.y * 0.35
      : probeSize.y <= 3.5
        ? Math.max(1.55, Math.min(2.1, probeSize.y * 0.75 + 0.55))
        : Math.min(9.5, Math.max(1.8, probeSize.y * 0.14))

    const baseAngle = entry.plan.yaw + 0.68
    const offsets = [0, 0.7, -0.7, 1.4, -1.4, 2.2, -2.2, Math.PI]
    const sunX = this.sky.state.sunDirection[0]
    const sunZ = this.sky.state.sunDirection[2]

    let bestScore = -Infinity
    const bestDir = new THREE.Vector3(Math.sin(baseAngle), 0, Math.cos(baseAngle))
    const candPos = new THREE.Vector3()

    for (const off of offsets) {
      const a = baseAngle + off
      const dx = Math.sin(a)
      const dz = Math.cos(a)
      const cx = target.x + dx * dist
      const cz = target.z + dz * dist
      const cy = isAir ? target.y + eyeOffset : Math.max(surfaceHeight(cx, cz) + 1.45, box.min.y + eyeOffset)
      candPos.set(cx, cy, cz)
      const clear = this.isSightlineClear(candPos, target, entry.object)
      // Prefer clear sightlines with front/side sun illumination (cam direction aligned with sun direction).
      const sunAlign = dx * sunX + dz * sunZ
      const score = (clear.terrainClear ? 100 : 0) + (clear.objectClear ? 50 : 0) + sunAlign * 4 - Math.abs(off) * 0.3
      if (score > bestScore) {
        bestScore = score
        bestDir.set(dx, 0, dz)
      }
    }

    const camPos = this.fitPointsCamera(boxCorners(box), target, bestDir, dist, (d) => {
      const cx = target.x + bestDir.x * d
      const cz = target.z + bestDir.z * d
      return isAir ? target.y + eyeOffset : Math.max(surfaceHeight(cx, cz) + 1.45, box.min.y + eyeOffset)
    })
    this.moveCamera(camPos, target, instant)
    this.onChange()
  }

  /** Focuses an instance of `asset` (or currently selected/placed assets), spawning one nearby if needed. */
  async focusAsset(asset = this.selected, instant = false): Promise<void> {
    const { entries, registry, world, seed } = this
    if (asset) {
      const matching = entries.filter((e) => e.asset.id === asset.id)
      if (matching.length) {
        const focused = this.focused
        const idx = focused && focused.asset.id === asset.id ? (matching.indexOf(focused) + 1) % matching.length : 0
        this.frameAsset(matching[idx], instant)
        return
      }
      // No instance of this asset is placed yet: place one at the nearest plausible spot around focus.
      const cx = this.controls.target.x
      const cz = this.controls.target.z
      const direct = await placeAsset(
        registry,
        asset.id,
        world,
        world.frame,
        cx,
        cz,
        `${seed}:${this.placed.length}`,
        this.overrides
      )
      if (direct) {
        const entry = this.addEntry(direct.plan, direct.object, asset)
        this.frameAsset(entry, instant)
        return
      }
      for (const radius of [35, 140, 500, 1500, 3000, 6000]) {
        const plans = planSpawns(registry, world, world.frame, cx, cz, radius, 1, `${seed}:focus:${asset.id}`, {
          ids: [asset.id]
        })
        if (plans.length) {
          const plan = plans[0]
          const object = await registry.create(plan.id, this.overrides, plan.seed)
          const entry = this.addEntry(plan, object, asset)
          this.frameAsset(entry, instant)
          return
        }
      }
      this.hud.textContent = `no plausible ${asset.placement.surface} spot found nearby for ${asset.name}`
      return
    }

    const surfaceEntries = entries.filter((e) => e.asset.placement.surface !== 'air')
    const pool = surfaceEntries.length ? surfaceEntries : entries
    if (!pool.length) return
    const currentIdx = this.focused ? pool.indexOf(this.focused) : -1
    this.focusCycle = currentIdx >= 0 ? (currentIdx + 1) % pool.length : 0
    this.frameAsset(pool[this.focusCycle], instant)
  }

  /** Click (not orbit-drag) the terrain or ocean surface to place the selected asset. Returns the detach function. */
  attachPointer(dom: HTMLElement): () => void {
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const world = this.world
    const seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -world.options.seaLevel)
    const seaHit = new THREE.Vector3()
    let down: [number, number] = [0, 0]
    const onDown = (e: PointerEvent) => {
      down = [e.clientX, e.clientY]
    }
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return
      pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1)
      raycaster.setFromCamera(pointer, this.camera)
      const hit = raycaster.intersectObject(this.env.terrain!.object, true)[0]
      if (raycaster.ray.intersectPlane(seaPlane, seaHit)) {
        const seaDist = raycaster.ray.origin.distanceTo(seaHit)
        if (
          world.height(seaHit.x, seaHit.z) < world.options.seaLevel - globeDrop(seaHit.x, seaHit.z) &&
          (!hit || seaDist < hit.distance)
        ) {
          void this.place(seaHit.x, seaHit.z)
          return
        }
      }
      if (hit) void this.place(hit.point.x, hit.point.z)
    }
    dom.addEventListener('pointerdown', onDown)
    dom.addEventListener('pointerup', onUp)
    return () => {
      dom.removeEventListener('pointerdown', onDown)
      dom.removeEventListener('pointerup', onUp)
    }
  }

  /** The opening shot: spawn the first exhibits, then focus `?focus=` (an asset id or search) or frame the overview. */
  async start(focusParam: string | null): Promise<void> {
    await this.spawn('')
    this.exhibitsTask?.done('Exhibits placed')
    if (focusParam) {
      const match = this.registry.get(focusParam) ?? this.registry.search(focusParam, 1)[0]?.asset
      if (match) {
        this.select(match)
        await this.focusAsset(match, true)
      } else this.frameOverview(true)
    } else {
      this.frameOverview(true)
    }
  }

  /** Per frame: the camera glide, ground clearance, shadow bands, sky/sun follow (if `follow`) and water. */
  tick(dt: number, follow = true): void {
    const { glide, camera, controls, env } = this
    if (glide.active) {
      glide.elapsed = Math.min(glide.duration, glide.elapsed + dt)
      const t = glide.elapsed / glide.duration
      const ease = 1 - (1 - t) ** 3
      camera.position.lerpVectors(glide.fromPos, glide.toPos, ease)
      controls.target.lerpVectors(glide.fromTarget, glide.toTarget, ease)
      if (t >= 1) glide.active = false
    }

    controls.update()
    keepAboveGround(camera, this.surfaceHeight, 1.2)
    this.syncShadowRange(camera.position.distanceTo(controls.target))
    if (follow) env.follow(controls.target, 0)

    const alt = Math.max(0, this.sky.state.altitude)
    const ocean = env.ocean!
    const rivers = env.rivers!
    ocean.object.visible = alt < 20_000
    rivers.object.visible = alt < 8_000
    ocean.update(dt)
    rivers.update(dt)
  }
}

/** Wires the page's panel (search, filters, results, actions, F/O keys) and `#hud` to `gallery`. Returns the unbind function. */
export function bindGalleryPanel(gallery: Gallery): () => void {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const search = $<HTMLInputElement>('search')
  const results = $<HTMLDivElement>('results')
  const category = $<HTMLSelectElement>('category')
  const kind = $<HTMLSelectElement>('kind')
  const packageOf = $<HTMLSelectElement>('package')
  const focusBtn = $<HTMLButtonElement>('focus')
  const { registry, filter } = gallery
  const ac = new AbortController()
  const on = <K extends keyof HTMLElementEventMap>(el: EventTarget, type: K, fn: (e: HTMLElementEventMap[K]) => void) =>
    el.addEventListener(type, fn as EventListener, { signal: ac.signal })

  const render = () => {
    const found = registry.search(search.value.trim(), 120, filter)
    results.replaceChildren(
      ...found.map(({ asset }) => {
        const button = document.createElement('button')
        button.className = asset === gallery.selected ? 'on' : ''
        button.append(
          asset.name,
          Object.assign(document.createElement('small'), {
            textContent: `${asset.category} · ${asset.package} · ${asset.placement.surface}`
          })
        )
        button.onclick = () => gallery.select(asset)
        button.ondblclick = () => void gallery.focusAsset(asset)
        return button
      })
    )
    focusBtn.disabled = !gallery.selected && gallery.entries.length === 0
    gallery.hud.textContent = gallery.status(found.length)
  }

  const fill = (selectEl: HTMLSelectElement, values: string[]) => {
    for (const value of [...new Set(values)].sort()) selectEl.add(new Option(value, value))
    on(selectEl, 'change', () => {
      filter.category = category.value || undefined
      filter.surface = (kind.value || undefined) as AssetFilter['surface']
      filter.package = packageOf.value || undefined
      render()
    })
  }
  fill(
    category,
    registry.list().map((a) => a.category)
  )
  fill(kind, ['ground', 'water', 'underwater', 'air', 'shore'])
  fill(
    packageOf,
    registry.list().map((a) => a.package)
  )
  on(search, 'input', render)
  on($('scatter'), 'click', () => void gallery.spawn(search.value.trim()))
  on($('save'), 'click', () => gallery.save())
  on($('clear'), 'click', () => gallery.clear())
  on(focusBtn, 'click', () => void gallery.focusAsset())
  on($('overview'), 'click', () => gallery.frameOverview())
  on(window as unknown as HTMLElement, 'keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
    if (e.key === 'f' || e.key === 'F') void gallery.focusAsset()
    else if (e.key === 'o' || e.key === 'O') gallery.frameOverview()
  })
  gallery.onChange = render
  render()
  return () => {
    ac.abort()
    gallery.onChange = () => {}
    for (const el of [category, kind, packageOf]) el.length = 1
  }
}

// Coastal Plains & Utah scatter + footprint-masked universal ambient grass around placed gallery assets.
export const GALLERY_SPECIES: VegetationSpecies[] = [
  {
    name: 'sagebrush',
    density: 0.42,
    group: 'shrub',
    spacing: 3.0,
    maxSlope: 0.82,
    cluster: { scale: 42, threshold: 0.38, strength: 0.72 }
  },
  {
    name: 'rabbitbrush',
    density: 0.34,
    group: 'shrub',
    spacing: 3.0,
    maxSlope: 0.82,
    cluster: { scale: 38, threshold: 0.4, strength: 0.7 }
  },
  {
    name: 'creosote',
    density: 0.22,
    group: 'shrub',
    spacing: 3.4,
    maxSlope: 0.8,
    cluster: { scale: 46, threshold: 0.44, strength: 0.68 }
  },
  {
    name: 'yucca',
    density: 0.2,
    group: 'shrub',
    spacing: 3.2,
    maxSlope: 0.8,
    cluster: { scale: 44, threshold: 0.45, strength: 0.7 }
  },
  {
    name: 'savannahGrass',
    density: 0.48,
    group: 'understory',
    spacing: 2.1,
    maxSlope: 0.84,
    cluster: { scale: 28, threshold: 0.36, strength: 0.74 }
  },
  {
    name: 'bunchgrass',
    density: 0.52,
    group: 'understory',
    spacing: 2.0,
    maxSlope: 0.86,
    cluster: { scale: 24, threshold: 0.34, strength: 0.72 }
  },
  {
    name: 'fern',
    density: 0.28,
    group: 'understory',
    spacing: 2.2,
    maxSlope: 0.8,
    cluster: { scale: 26, threshold: 0.44, strength: 0.7 }
  },
  {
    name: 'juniper',
    density: 0.26,
    group: 'aridWoodland',
    spacing: 7.5,
    maxSlope: 0.74,
    cluster: { scale: 72, threshold: 0.44, strength: 0.76 }
  },
  {
    name: 'pinyon',
    density: 0.24,
    group: 'aridWoodland',
    spacing: 8.0,
    maxSlope: 0.74,
    cluster: { scale: 78, threshold: 0.46, strength: 0.76 }
  },
  {
    name: 'scrubOak',
    density: 0.26,
    group: 'aridWoodland',
    spacing: 6.5,
    maxSlope: 0.76,
    cluster: { scale: 68, threshold: 0.42, strength: 0.74 }
  },
  {
    name: 'cottonwood',
    density: 0.22,
    group: 'broadleaf',
    spacing: 11.0,
    maxSlope: 0.6,
    cluster: { scale: 95, threshold: 0.46, strength: 0.78 }
  },
  {
    name: 'oak',
    density: 0.24,
    group: 'broadleaf',
    spacing: 11.5,
    maxSlope: 0.65,
    cluster: { scale: 105, threshold: 0.44, strength: 0.76 }
  },
  { name: 'boulder', density: 0.12 },
  { name: 'rock', density: 0.18 }
]
const SMALL_GALLERY_FLORA = /^(sagebrush|rabbitbrush|creosote|yucca|savannahGrass|bunchgrass|fern|boulder|rock)$/

/** `createVegetationLayers` options of the flora (without `seed`, `density` and `renderer`). */
export const GALLERY_VEGETATION = {
  species: GALLERY_SPECIES,
  variants: 1,
  castShadow: true,
  lodDistances: [40, 120, 240],
  impostor: { mode: 'octahedral', frames: 4, size: 128, hemisphere: true, alphaTest: 0.5 }
} satisfies Partial<VegetationOptions>

/** `Scatter` options of the flora. */
export const GALLERY_SCATTER = { maxDistance: 190, buildBudget: 2 }

/** `Grass` options of the ambient grass (without its terrain, density and colour functions). */
export const GALLERY_GRASS: GrassInput = {
  preset: 'utahSteppe',
  type: 'blades',
  detail: 'ambient',
  tileSize: 25,
  maxDistance: 95,
  bladeWidth: 0.045,
  lods: [
    { distance: 14, density: 1, segments: 2 },
    { distance: 36, density: 0.38, segments: 1 },
    { distance: 68, density: 0.14, segments: 1 },
    { distance: 95, density: 0.04, segments: 1 }
  ],
  maxBladeHeight: 0.34,
  cameraClearance: 2.6,
  maxSlope: 0.82,
  buildBudget: 2
}

/** The flora's masks: vegetation density, grass terrain/density and biome-tinted grass colour, kept off the exhibits and water. */
export function galleryFlora(gallery: Gallery) {
  const { world, entries, camera } = gallery
  const frame = world.frame
  const floraSample = createSample(8)
  const floraCheckSample = createSample(8)
  let lastFloraX = NaN
  let lastFloraZ = NaN
  const sampleRaw = (lx: number, lz: number, out: typeof floraSample) => {
    const bp = frame.basePoint(lx, lz)
    world.sampleAt(bp[0], bp[1], bp[2], out)
    return out
  }
  const sampleFloraCached = (lx: number, lz: number) => {
    if (lx === lastFloraX && lz === lastFloraZ) return floraSample
    lastFloraX = lx
    lastFloraZ = lz
    return sampleRaw(lx, lz, floraSample)
  }
  const isNearPlacedAsset = (x: number, z: number, pad: number): boolean => {
    for (const e of entries) {
      if (e.asset.placement.surface === 'air') continue
      const r = e.radius + pad
      if (Math.hypot(x - e.plan.x, z - e.plan.z) < r) return true
    }
    return false
  }
  const isNearWaterGallery = (lx: number, lz: number, margin: number): boolean => {
    const seaElev = world.options.seaLevel
    for (const [dx, dz] of [
      [0, 0],
      [margin, 0],
      [-margin, 0],
      [0, margin],
      [0, -margin]
    ]) {
      const s = dx === 0 && dz === 0 ? sampleFloraCached(lx, lz) : sampleRaw(lx + dx, lz + dz, floraCheckSample)
      if (s.elevation < seaElev + 0.85) return true
      if (!Number.isNaN(s.waterLevel) && s.elevation <= s.waterLevel + 0.6) return true
      if (s.river > 0.012) return true
    }
    return false
  }

  const density = (name: string, x: number, z: number) => {
    const isSmall = SMALL_GALLERY_FLORA.test(name)
    if (isNearPlacedAsset(x, z, isSmall ? 3.2 : 8.5)) return 0
    if (!isSmall && Math.hypot(x - camera.position.x, z - camera.position.z) < 22) return 0
    if (isNearWaterGallery(x, z, isSmall ? 1.5 : 4.5)) return 0
    const s = sampleFloraCached(x, z)
    const aboveSea = s.elevation - world.options.seaLevel
    if (aboveSea < (isSmall ? 0.9 : 2.2)) return 0
    if (s.temperature < world.options.ground.snowTemperature) return 0
    let w = 0
    for (let k = 0; k < s.count; k++) {
      const b = world.options.biomes[s.biomes[k]]
      const entry = b?.scatter.find((e) => e.species === name)
      if (entry) w += s.weights[k] * entry.probability
    }
    if (w > 0) return Math.min(1, w * (isSmall ? 1.3 : 0.85))
    const shoreFactor = THREE.MathUtils.smoothstep(aboveSea, 1.0, 3.2)
    if (name === 'sagebrush' || name === 'bunchgrass' || name === 'savannahGrass') return 0.32 * shoreFactor
    if (name === 'rabbitbrush' || name === 'creosote' || name === 'yucca') return 0.2 * shoreFactor
    if (name === 'juniper' || name === 'pinyon' || name === 'scrubOak')
      return 0.14 * THREE.MathUtils.smoothstep(aboveSea, 2.5, 9.0)
    return 0
  }

  const biomeTintTable = new Float32Array(world.options.biomes.length * 3)
  {
    const baseStyle = grassPresets.utahSteppe
    const bc0 = new THREE.Color(baseStyle.baseColor)
    const bc1 = new THREE.Color(baseStyle.tipColor)
    const bm = [bc0.r * 0.45 + bc1.r * 0.55, bc0.g * 0.45 + bc1.g * 0.55, bc0.b * 0.45 + bc1.b * 0.55]
    const tc0 = new THREE.Color()
    const tc1 = new THREE.Color()
    const gc = new THREE.Color()
    for (let i = 0; i < world.options.biomes.length; i++) {
      const b = world.options.biomes[i]
      const pName = (
        b.grass.preset && b.grass.preset in grassPresets ? b.grass.preset : 'utahSteppe'
      ) as GrassPresetName
      const st = grassPresets[pName]
      tc0.set(st.baseColor)
      tc1.set(st.tipColor)
      gc.set(b.groundTint)
      const tr = (tc0.r * 0.45 + tc1.r * 0.55) * 0.72 + bm[0] * gc.r * 1.25 * 0.28
      const tg = (tc0.g * 0.45 + tc1.g * 0.55) * 0.72 + bm[1] * gc.g * 1.25 * 0.28
      const tb = (tc0.b * 0.45 + tc1.b * 0.55) * 0.72 + bm[2] * gc.b * 1.25 * 0.28
      biomeTintTable[i * 3] = Math.min(1.45, Math.max(0.85, (tr + 0.04) / (bm[0] + 0.04)))
      biomeTintTable[i * 3 + 1] = Math.min(1.45, Math.max(0.85, (tg + 0.04) / (bm[1] + 0.04)))
      biomeTintTable[i * 3 + 2] = Math.min(1.45, Math.max(0.85, (tb + 0.04) / (bm[2] + 0.04)))
    }
  }
  const grassColorOut: [number, number, number] = [1, 1, 1]
  const grassTerrain = (x: number, z: number): number => {
    if (isNearPlacedAsset(x, z, 2.0)) return NaN
    const s = sampleFloraCached(x, z)
    if (s.elevation < world.options.seaLevel + 0.9) return NaN
    if (!Number.isNaN(s.waterLevel) && s.elevation <= s.waterLevel + 0.55) return NaN
    if (s.river > 0.012) return NaN
    if (s.temperature < world.options.ground.snowTemperature) return NaN
    return world.height(x, z)
  }
  const grassDensity = (x: number, z: number) => {
    if (isNearPlacedAsset(x, z, 2.0)) return 0
    const s = sampleFloraCached(x, z)
    const aboveSea = s.elevation - world.options.seaLevel
    const aboveWater = Number.isNaN(s.waterLevel) ? Infinity : s.elevation - s.waterLevel
    if (aboveSea < 0.9 || aboveWater < 0.55 || s.river > 0.012) return 0
    const seaFade = THREE.MathUtils.smoothstep(aboveSea, 0.9, 2.2)
    const waterFade = Number.isNaN(s.waterLevel) ? 1 : THREE.MathUtils.smoothstep(aboveWater, 0.55, 1.4)
    let minPad = 1
    for (const e of entries) {
      if (e.asset.placement.surface === 'air') continue
      const d = Math.hypot(x - e.plan.x, z - e.plan.z) - (e.radius + 2.0)
      if (d < 2.5) minPad = Math.min(minPad, THREE.MathUtils.smoothstep(d, 0, 2.5))
    }
    return Math.min(1, 0.8 * seaFade * waterFade * minPad)
  }
  const sampleColor = (x: number, z: number) => {
    const s = sampleFloraCached(x, z)
    let r = 0,
      g = 0,
      b = 0,
      wSum = 0
    for (let k = 0; k < s.count; k++) {
      const idx = s.biomes[k]
      const w = s.weights[k]
      r += biomeTintTable[idx * 3] * w
      g += biomeTintTable[idx * 3 + 1] * w
      b += biomeTintTable[idx * 3 + 2] * w
      wSum += w
    }
    if (wSum > 1e-4) {
      grassColorOut[0] = r / wSum
      grassColorOut[1] = g / wSum
      grassColorOut[2] = b / wSum
    } else {
      grassColorOut[0] = grassColorOut[1] = grassColorOut[2] = 1
    }
    return grassColorOut
  }
  return { density, grassTerrain, grassDensity, sampleColor }
}
