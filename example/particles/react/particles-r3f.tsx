import * as THREE from 'three/webgpu'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Sky as SkyImpl } from 'threejs-sky'
import {
  DEMO_GLOBE_ATMOSPHERE,
  DEMO_GLOBE_CLOUDS,
  DEMO_GLOBE_PLANET_CENTER,
  DEMO_GLOBE_RADIUS,
  createGlobeTerrain,
  createGlobeWorld,
  setGlobeSkySun,
  syncGlobeTerrain,
  updateGlobeClipPlanes
} from '../../shared/globe'
import {
  ParticleGrid,
  ParticleLighting,
  Particles,
  merge,
  type ParticleGridImpl,
  type ParticleInput,
  type ParticleSystemImpl
} from 'threejs-particles/react'
import {
  BONFIRE_FLAT_PAD,
  BONFIRE_SKY,
  BONFIRE_VIEW,
  configureBonfireSky,
  createBonfireScene,
  createFireLight,
  panels,
  updateFireLight,
  type BonfireScene
} from '../shared/particles.panel'
import { Post, View, mount, useHud, useSpec } from '../../shared/r3f-shared'
import { createGroundMaterial } from '../../shared/shared'

// threejs-particles in React Three Fiber: the grounded bonfire of particles.ts with <Particles> × 4 (premultiplied
// blackbody flames, lit volumetric smoke, spark streaks, rising heat haze) in a <ParticleGrid> plume, under a dusk
// <Sky> with PMREM IBL, charred logs, blackbody ember bed, stone ring, scorched earth, and shadowed firelight.
const spec = panels['threejs-particles']
const lighting = new ParticleLighting()

type Ref<T> = { current: T | null }

/**
 * The fire's splats into the grid (P2G): heat from the flames, density from the smoke. Inside `<ParticleGrid>` after
 * the systems, so it runs after they update and before the grid resolves (`splat` builds each pass once).
 */
function Splats({
  flames,
  smoke,
  grid
}: {
  flames: Ref<ParticleSystemImpl>
  smoke: Ref<ParticleSystemImpl>
  grid: Ref<ParticleGridImpl>
}) {
  const gl = useThree((s) => s.gl) as unknown as THREE.WebGPURenderer
  useFrame(() => {
    const isWebGPU = (gl.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend === true
    const f = flames.current,
      s = smoke.current,
      g = grid.current
    if (!isWebGPU || !f || !s || !g) return
    const cell = g.cellSize()
    gl.compute([
      g.splat(f, 0, (p) => p.temperature.sub(400).max(0).div(1200).mul(0.02)), // heat per second
      g.splat(s, 1, (p) =>
        p.size
          .mul(p.size)
          .mul(p.size)
          .mul(0.2 / (cell.x * cell.y * cell.z))
          .mul(p.t.oneMinus())
      )
    ])
  })
  return null
}

/** Updates the ember shader clock, noise-driven firelight shadows and particle sun/sky uniforms before particles step. */
function StageSync({ sky, bonfire, fireLight }: { sky: SkyImpl; bonfire: BonfireScene; fireLight: THREE.PointLight }) {
  const scene = useThree((s) => s.scene)
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3 } | null
  const elapsed = useRef(0)
  useEffect(() => {
    configureBonfireSky(sky, controls?.target)
  }, [sky, controls])
  useFrame((_, dt) => {
    elapsed.current += Math.min(0.1, dt)
    bonfire.time.value = elapsed.current % 1000
    updateFireLight(fireLight, elapsed.current)
    lighting.fromScene(scene)
  })
  return null
}

function BonfireStage({ onSky }: { onSky: (sky: SkyImpl | null) => void }) {
  const { gl, scene, camera } = useThree()
  const world = useMemo(() => createGlobeWorld({ flatPad: BONFIRE_FLAT_PAD }), [])
  const stageRef = useRef<{
    sky: SkyImpl
    terrain: ReturnType<typeof createGlobeTerrain>
  } | null>(null)

  useEffect(() => {
    const renderer = gl as unknown as THREE.WebGPURenderer
    const terrain = createGlobeTerrain(world, camera, scene)
    const sky = new SkyImpl({
      renderer,
      scene,
      camera,
      world,
      ...BONFIRE_SKY,
      clock: { date: '2026-06-21T12:00:00Z', paused: true },
      observer: {
        frame: 'planet',
        planetCenter: DEMO_GLOBE_PLANET_CENTER,
        latitude: 90,
        longitude: 0
      },
      atmosphere: DEMO_GLOBE_ATMOSPHERE,
      clouds: { ...DEMO_GLOBE_CLOUDS, coverage: 0.38 }
    })
    setGlobeSkySun(sky, 3.8, 255)
    configureBonfireSky(sky)
    syncGlobeTerrain(terrain, world, sky.state.sunDirection)
    stageRef.current = { sky, terrain }
    onSky(sky)
    return () => {
      stageRef.current = null
      onSky(null)
      terrain.dispose()
      sky.dispose()
      scene.environment = null
      scene.fog = null
    }
  }, [gl, scene, camera, world, onSky])

  useFrame((_, dt) => {
    const s = stageRef.current
    if (!s) return
    if (camera instanceof THREE.PerspectiveCamera) {
      updateGlobeClipPlanes(camera, DEMO_GLOBE_PLANET_CENTER, DEMO_GLOBE_RADIUS, 0.1)
    }
    s.sky.update(Math.min(0.1, dt))
    syncGlobeTerrain(s.terrain, world, s.sky.state.sunDirection)
    s.terrain.update()
  })

  return null
}

function Fire({ sky }: { sky: SkyImpl }) {
  const options = {
    flames: useSpec('flames', spec.flames),
    smoke: useSpec('smoke', spec.smoke),
    sparks: useSpec('sparks', spec.sparks),
    haze: useSpec('haze', spec.haze)
  }
  const grid = useSpec('grid', spec.grid)
  // The panel leaves the structural settings out: they come from the manifest's starting values.
  const props = (name: keyof typeof options): ParticleInput =>
    merge(structuredClone(spec[name].target ?? {}) as ParticleInput, options[name] as ParticleInput)
  const refs = {
    haze: useRef<ParticleSystemImpl>(null),
    smoke: useRef<ParticleSystemImpl>(null),
    flames: useRef<ParticleSystemImpl>(null),
    sparks: useRef<ParticleSystemImpl>(null),
    grid: useRef<ParticleGridImpl>(null)
  }
  const ref = (name: keyof typeof refs, renderOrder: number) => (impl: ParticleSystemImpl | null) => {
    if (impl) impl.object.renderOrder = renderOrder
    refs[name].current = impl
  }
  const bonfire = useMemo(() => createBonfireScene(createGroundMaterial), [])
  useEffect(() => () => bonfire.dispose(), [bonfire])
  const fireLight = useMemo(() => createFireLight(), [])
  useEffect(() => () => fireLight.dispose(), [fireLight])

  const fps = useRef(60)
  useFrame((_, dt) => {
    fps.current = fps.current * 0.95 + (1 / Math.max(1e-3, dt)) * 0.05
  })
  useEffect(() => void Object.assign(window, { ...refs, sky, fireLight, bonfire }), [sky, fireLight, bonfire])
  useHud(
    () =>
      `threejs-particles · <Particles> × 4 + <ParticleGrid>\n${fps.current.toFixed(0)} fps · ${[refs.haze, refs.flames, refs.smoke, refs.sparks].reduce((n, r) => n + (r.current?.capacity ?? 0), 0)} particle slots`
  )
  return (
    <>
      <StageSync sky={sky} bonfire={bonfire} fireLight={fireLight} />
      <primitive object={bonfire.object} />
      <primitive object={fireLight} />
      <Particles ref={ref('haze', 1)} {...props('haze')} lighting={lighting} />
      <Particles ref={ref('flames', 3)} {...props('flames')} lighting={lighting} />
      {/* The smoke and sparks read the plume grid (heat lifts them, smoke density shadows the smoke); flames and haze don't. */}
      <ParticleGrid ref={refs.grid} {...grid} resolution={spec.grid.target?.resolution}>
        <Particles ref={ref('smoke', 2)} {...props('smoke')} lighting={lighting} />
        <Particles ref={ref('sparks', 4)} {...props('sparks')} lighting={lighting} />
        <Splats flames={refs.flames} smoke={refs.smoke} grid={refs.grid} />
      </ParticleGrid>
    </>
  )
}

function Scene() {
  const [sky, setSky] = useState<SkyImpl | null>(null)
  return (
    <>
      <BonfireStage onSky={setSky} />
      {sky && <Fire sky={sky} />}
      <Post output={(color) => color.add(bloom(color, 0.22, 0.35, 1.35))} />
      <View position={BONFIRE_VIEW.position} target={BONFIRE_VIEW.target} />
    </>
  )
}

mount(<Scene />, { fov: 50, near: 0.1, far: 350_000 }, { toneMapping: THREE.AgXToneMapping })
