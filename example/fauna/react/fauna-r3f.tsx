import type * as THREE from 'three/webgpu'
import { useEffect, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { useControls } from 'leva'
import { createSample, type LocalFrame } from 'threejs-biomes'
import { cloneBlenderTemplate, loadBlenderAssets } from 'threejs-city'
import { FISH_SPECIES, Fauna, Fish, FishImpl, type FaunaImpl } from 'threejs-fauna/react'
import { panels } from '../shared/fauna.panel'
import { createGlobeWorld } from '../../shared/globe'
import { DemoWorld, View, mount, useHud, useSpec } from '../../shared/r3f-shared'

// threejs-fauna in React Three Fiber. Gallery: a <Fish> per species swimming in place, each species
// editable. River mouth: one <Fauna> (fish schools and bird flocks) streaming around the camera on a
// threejs-biomes world. Every control is a component prop, from the same panel manifest as fauna.ts
// (fauna.panel.ts lists the few options left out, and why); nothing is remounted when it changes.
const spec = panels['threejs-fauna']
const IDS = Object.keys(FISH_SPECIES)
// Each gallery fish's folder starts at its preset's settings (seeds 1, 2, …), as in fauna.ts.
const START = IDS.map((preset, i) => {
  const fish = new FishImpl({ preset, seed: i + 1 })
  const settings = structuredClone(fish.settings)
  fish.dispose()
  return settings
})

/** One gallery fish and its folder. `all` scales its speed and adds to its turn (fauna.ts's "all fish" folder). */
function GalleryFish({ id, i, all }: { id: string; i: number; all: { speed: number; turn: number } }) {
  const settings = useSpec('Fish', { ...spec.Fish, target: START[i] }, { collapsed: true, folder: `Fish: ${id}` })
  return (
    // Each fish shown about 0.6 m long so small and large species compare by shape.
    <group
      position={[(i % 4) * 0.9 - 1.35, 1.4 - Math.floor(i / 4) * 0.7, 0]}
      rotation-y={Math.PI / 2}
      scale={0.6 / FISH_SPECIES[id].length}
    >
      <Fish
        {...settings}
        preset={id}
        speed={settings.speed * all.speed}
        turn={Math.max(-1, Math.min(1, settings.turn + all.turn))}
      />
    </group>
  )
}

function Gallery() {
  const all = useControls('All fish', { speed: { value: 1, min: 0, max: 4 }, turn: { value: 0, min: -1, max: 1 } })
  useHud(() => `threejs-fauna · <Fish> × ${IDS.length} species, each shown ~0.6 m long\none InstancedMesh each`)
  return (
    <>
      <DemoWorld
        omit={['water', 'trees', 'grass', 'scatter', 'props', 'vehicles']}
        flatPad={{ radius: 30, falloff: 80, elevation: -0.6 }}
        target={[0, 0.7, 0]}
        extent={10}
      />
      {IDS.map((id, i) => (
        <GalleryFish key={id} id={id} i={i} all={all} />
      ))}
      <View position={[0, 0.7, 3.4]} target={[0, 0.7, 0]} />
    </>
  )
}

// A river mouth in seed 26 on the north-pole globe; render space is centred on the local tangent origin.
const world = createGlobeWorld({ seed: 26 })
const CENTER: [number, number] = [0, 0]
const ORIGIN = world.frame.origin
const s = createSample(8)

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

/** Dry-bank pasture herd featuring all 6 Blender livestock GLBs. */
function BlenderLivestock({ frame, seaLevel }: { frame: LocalFrame; seaLevel: number }) {
  const ref = useRef<THREE.Group>(null)
  useEffect(() => {
    let cancelled = false
    void loadBlenderAssets(BLENDER_LIVESTOCK_IDS, { fallback: false }).then((templates) => {
      const group = ref.current
      if (cancelled || !group) return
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
    })
    return () => {
      cancelled = true
      ref.current?.clear()
    }
  }, [frame, seaLevel])
  return <group ref={ref} name="BlenderLivestock" />
}

function RiverMouth() {
  const { camera, controls } = useThree() as unknown as {
    camera: import('three/webgpu').Camera
    controls: { target: { x: number; z: number } } | null
  }
  const [fauna, setFauna] = useState<FaunaImpl | null>(null)
  const { fishOn, birdsOn } = useControls('Fauna', {
    fishOn: { value: true, label: 'fish' },
    birdsOn: { value: true, label: 'birds' }
  })
  // Each layer's seed and states are in its own folder (Fauna's shared ones are just those).
  const fish = useSpec('FishSchools', spec.FishSchools, { collapsed: true })
  const birds = useSpec('BirdFlocks', spec.BirdFlocks, { collapsed: true })
  useEffect(() => void Object.assign(window, { fauna }), [fauna]) // for the console
  useHud(() => {
    const t = controls?.target ?? { x: 0, z: 0 }
    world.frame.sample(CENTER[0] + t.x, CENTER[1] + t.z, s, 1)
    const f = fauna?.layers.fish?.stats,
      b = fauna?.layers.birds?.stats
    return [
      'threejs-fauna · <Fauna> (fish schools + bird flocks)',
      `fish: ${f?.animals ?? 0} in ${f?.groups ?? 0} schools · ${f?.pending ?? 0} tiles pending`,
      `birds: ${b?.animals ?? 0} in ${b?.groups ?? 0} flocks`,
      `target: ${s.waterLevel === s.waterLevel ? `${(s.waterLevel - s.elevation).toFixed(1)} m of ${s.river > 0.25 ? 'river' : 'sea'} water` : 'dry'} · ${s.temperature.toFixed(1)} °C`
    ].join('\n')
  })
  return (
    <>
      <DemoWorld omit={['props', 'vehicles']} world={world} clearRadius={18} target={[0, 0, 0]} extent={300} />
      <Fauna
        ref={setFauna}
        world={world}
        origin={ORIGIN}
        predators={[{ object: camera, radius: 3 }]}
        fish={fishOn && fish}
        birds={birdsOn && birds}
      />
      <BlenderLivestock frame={world.frame} seaLevel={world.options.seaLevel} />
      <View position={[-40, 25, 60]} target={[0, -1, 0]} />
    </>
  )
}

function Scene() {
  const { view } = useControls('Scene', { view: { value: 'gallery', options: ['gallery', 'river mouth'] } })
  return view === 'gallery' ? <Gallery /> : <RiverMouth />
}

mount(<Scene />, { fov: 50, near: 0.1, far: 350_000 })
