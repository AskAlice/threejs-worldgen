import * as THREE from 'three/webgpu'
import { earthLike, World, WorldTerrain, type TerrainInput, type WorldInput, type HeightModifier } from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'
import type { AtmosphereOptions, CloudOptions, Sky } from 'threejs-sky'
import { clipPlanes } from 'threejs-sky'

/**
 * Shared spherical globe radius for all demos (metres):
 * 4 cm curvature drop at 100 m (nearly flat up close) and ~1.04 m at 500 m,
 * while zooming out reveals a full round planet from space.
 */
export const DEMO_GLOBE_RADIUS = 120_000

/** North-pole world-space anchor placed at render-space (0, 0, 0). */
export const DEMO_GLOBE_ORIGIN: [number, number, number] = [0, DEMO_GLOBE_RADIUS, 0]

/** Planet center in render space relative to the north-pole tangent origin. */
export const DEMO_GLOBE_PLANET_CENTER: [number, number, number] = [0, -DEMO_GLOBE_RADIUS, 0]

/**
 * Unscaled atmosphere physics giving Earth-like optical depth across a 12 km shell
 * around our R = 120 km globe so clouds float at realistic 1–4.4 km altitudes.
 */
export const DEMO_GLOBE_ATMOSPHERE: Partial<AtmosphereOptions> = {
  scaleWithRadius: false,
  height: 12_000,
  rayleighScaleHeight: 2000,
  mieScaleHeight: 450,
  ozoneCenter: 5000,
  ozoneWidth: 3000,
  rayleigh: [5.8e-6 * 4, 13.5e-6 * 4, 33.1e-6 * 4],
  mie: 21e-6 * (1200 / 450),
  mieAbsorption: 4.4e-6 * (1200 / 450),
  ozone: [0.65e-6 * 5, 1.881e-6 * 5, 0.085e-6 * 5],
  layers: {
    troposphere: 4500,
    stratosphere: 8000,
    mesosphere: 10_500,
    karman: 12_000,
    thermosphere: 40_000,
    exosphere: 200_000
  }
}

/** Volumetric cumulus, stratus and cirrus layers matching the 12 km globe atmosphere. */
export const DEMO_GLOBE_CLOUDS: Partial<CloudOptions> = {
  enabled: true,
  coverage: 0.34,
  steps: 24,
  lightSteps: 3,
  cumulus: { amount: 1, altitude: [1200, 2100], size: [750, 2200] },
  stratus: { amount: 0.16, altitude: [1000, 1750], size: [2400, 4600] },
  cirrus: { amount: 0.55, altitude: [3400, 4400], size: [2500, 6000] },
  depth: 1200,
  featureSize: 9000,
  // Weather systems ~45 km across on the 120 km globe: storm clusters and clear gaps from orbit.
  systemSize: 45_000,
  haze: 34_000
}

/** Optional flat circular stage pad baked into a spherical `World`'s modifiers. */
export interface GlobeFlatPadOptions {
  /** Inner radius (metres) flattened to `elevation`. */
  radius: number
  /** Outer transition ramp (metres) back to natural terrain. */
  falloff?: number
  /** Radial elevation relative to sea level (default `0`). */
  elevation?: number
}

/** Options for {@link createGlobeWorld}. */
export interface GlobeWorldOptions extends WorldInput {
  /** Optional flat pad centered at render origin (north pole `[90, 0]`) for simulation/editor stages. */
  flatPad?: GlobeFlatPadOptions
  /** Use full `earthLike` climate/biome belts rather than temperate local north-pole defaults. */
  planetScale?: boolean
}

/**
 * Exact radial curvature drop (metres) beneath the tangent plane at `(x, z)` from the frame origin,
 * matching `threejs-biomes` `LocalFrame.height(x, z)`.
 */
export function globeDrop(x: number, z: number, radius = DEMO_GLOBE_RADIUS): number {
  if (radius <= 0) return 0
  const len = Math.hypot(x, radius, z)
  return radius * (1 - radius / len)
}

/**
 * Creates a spherical `threejs-biomes` `World` centered on the north pole `[90, 0]` (`R = 120 km`) so
 * local Y-up demos sit cleanly at `(0, y, 0)` with subtle curvature up close and full planet sphere on zoom-out.
 */
export function createGlobeWorld(options: GlobeWorldOptions = {}): World {
  const { flatPad, planetScale = false, modifiers: extraModifiers, ...rest } = options
  const radius = rest.radius ?? DEMO_GLOBE_RADIUS
  const modifiers: HeightModifier[] = extraModifiers ? [...extraModifiers] : []

  if (flatPad) {
    modifiers.push({
      type: 'circle',
      center: [0, radius, 0],
      radius: flatPad.radius,
      falloff: flatPad.falloff ?? Math.max(40, flatPad.radius * 1.4),
      height: flatPad.elevation ?? 0
    })
  }

  const input: WorldInput = planetScale
    ? earthLike({
        seed: 7,
        radius,
        origin: [28, -15],
        ...rest,
        modifiers
      })
    : {
        seed: 11,
        surface: 'sphere',
        radius,
        origin: [90, 0],
        climate: {
          poleTemperature: 16,
          equatorTemperature: 28,
          hadleyBelts: 0,
          ...rest.climate
        },
        ...rest,
        seaLevel: rest.seaLevel ?? -12,
        continents: {
          landBias: 0.22,
          ...rest.continents
        },
        modifiers
      }

  return new World(input)
}

/** Creates a streaming spherical `WorldTerrain` synchronized with `world.frame.origin`. */
export function createGlobeTerrain(
  world: World,
  camera: THREE.Camera,
  scene?: THREE.Object3D,
  options: TerrainInput = {}
): WorldTerrain {
  const canWorker = typeof Worker !== 'undefined'
  return new WorldTerrain({
    world,
    camera,
    scene,
    origin: world.frame.origin,
    lodFactor: 1.35,
    minChunkSize: 8,
    viewDistance: 240_000,
    receiveShadow: true,
    castShadow: false,
    buildBudget: 6,
    createWorker: canWorker ? () => new TerrainWorker() : undefined,
    material: { detail: 1, detailScale: 1.2, detailDistance: 240, bump: 1.0, ...options.material },
    ...options
  })
}

/** Keeps terrain planet lighting and floating origin synchronized with the active camera and sun direction. */
export function syncGlobeTerrain(
  terrain: WorldTerrain,
  world: World,
  sunDirection?: THREE.Vector3 | readonly [number, number, number],
  origin: readonly [number, number, number] = world.frame.origin
): void {
  const planetCenter: [number, number, number] = [-origin[0], -origin[1], -origin[2]]
  const dir: [number, number, number] | undefined = sunDirection
    ? Array.isArray(sunDirection)
      ? [sunDirection[0], sunDirection[1], sunDirection[2]]
      : [(sunDirection as THREE.Vector3).x, (sunDirection as THREE.Vector3).y, (sunDirection as THREE.Vector3).z]
    : undefined
  terrain.setPlanetFrame(planetCenter, world.options.radius || DEMO_GLOBE_RADIUS, dir)
}

/**
 * Computes solstice clock date + axial tilt configuration so a planet-frame `Sky` places its sun
 * at `(elevationDeg, azimuthDeg)` over the north-pole tangent origin.
 */
export function globeSunParams(elevationDeg: number, azimuthDeg: number): { date: string; axialTilt: number } {
  const neg = elevationDeg < 0
  const tilt = THREE.MathUtils.clamp(Math.abs(elevationDeg), 0.1, 85)
  const day = neg ? '2026-12-21' : '2026-06-21'
  const hours = ((((180 - azimuthDeg) / 15) % 24) + 24) % 24
  const hh = Math.floor(hours)
  const mm = Math.floor((hours - hh) * 60)
  const ss = Math.floor(((hours - hh) * 60 - mm) * 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    date: `${day}T${pad(hh)}:${pad(mm)}:${pad(ss)}Z`,
    axialTilt: tilt
  }
}

/**
 * Aims a planet-frame `Sky` over the north-pole origin at `(elevationDeg, azimuthDeg)` while keeping
 * orbital day/night illumination consistent from ground to space.
 */
export function setGlobeSkySun(sky: Sky, elevationDeg: number, azimuthDeg: number): THREE.Vector3 {
  const { date, axialTilt } = globeSunParams(elevationDeg, azimuthDeg)
  sky.set({
    clock: { date, paused: true },
    system: { home: { axialTilt } }
  })
  sky.update(0)
  return new THREE.Vector3(...sky.state.sunDirection)
}

/**
 * Adapts `PerspectiveCamera` near/far clip planes as altitude ranges from 1 m up to 350 km orbit
 * without losing foreground z-precision or clipping the far limb of the atmosphere.
 */
export function updateGlobeClipPlanes(
  camera: THREE.PerspectiveCamera,
  planetCenter: readonly [number, number, number] = DEMO_GLOBE_PLANET_CENTER,
  radius = DEMO_GLOBE_RADIUS,
  minNear = 0.5,
  atmosphereHeight = 12_000,
  groundElevation?: number
): void {
  const dx = camera.position.x - planetCenter[0]
  const dy = camera.position.y - planetCenter[1]
  const dz = camera.position.z - planetCenter[2]
  const radialAltitude = Math.max(0, Math.hypot(dx, dy, dz) - radius)
  const [near, far] = clipPlanes(radialAltitude, radius, atmosphereHeight, 0, minNear)
  let nextNear = Math.max(minNear, near * 0.25)
  if (
    groundElevation !== undefined &&
    Number.isFinite(groundElevation) &&
    dy > 0 &&
    Math.hypot(dx, dz) < radius * 0.5
  ) {
    const clearance = Math.max(0, camera.position.y - groundElevation)
    if (clearance <= 10) {
      nextNear = minNear
    } else {
      const [nearGround] = clipPlanes(clearance, radius, atmosphereHeight, 0, minNear)
      nextNear = Math.max(minNear, Math.min(nearGround * 0.25, clearance * 0.15))
    }
  }
  const nextFar = Math.max(65_000, far)
  if (Math.abs(camera.near - nextNear) > nextNear * 0.1 || Math.abs(camera.far - nextFar) > nextFar * 0.1) {
    camera.near = nextNear
    camera.far = nextFar
    camera.updateProjectionMatrix()
  }
}

/**
 * Builds a foreground `PlaneGeometry` whose vertices hug `world.height(x, z)` cleanly inside `size` and taper
 * smoothly underneath surrounding `WorldTerrain` near the perimeter (`0.4..0.5 * size`) to prevent seams or z-fighting.
 */
export function createGlobePatchGeometry(
  size: number,
  segments: number,
  height: (x: number, z: number) => number,
  options: { lift?: number; edgeDrop?: number; taperStart?: number } = {}
): THREE.BufferGeometry {
  const { lift = 0.06, edgeDrop = 0.9, taperStart = 0.38 } = options
  const half = size * 0.5
  const r0 = size * taperStart
  const geo = new THREE.PlaneGeometry(size, size, segments, segments).rotateX(-Math.PI / 2)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const r = Math.max(Math.abs(x), Math.abs(z))
    const t = THREE.MathUtils.smoothstep(r, r0, half)
    const offset = THREE.MathUtils.lerp(lift, -edgeDrop, t)
    pos.setY(i, height(x, z) + offset)
  }
  geo.computeVertexNormals()
  return geo
}
