import * as THREE from 'three/webgpu'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal, useFrame, useThree } from '@react-three/fiber'
import { useControls } from 'leva'
import {
  City,
  DEFAULT_CITY,
  mergeOptions,
  type CityImpl,
  type CityInput,
  type SettlementSize
} from 'threejs-city/react'
import { Props } from 'threejs-props/react'
import {
  DEFAULT_PLANNER_MAP,
  demoSites,
  drawPlannerMap,
  panels,
  PLANNER_MODES,
  plannerPopulation,
  siteInput,
  type PlannerMapOptions
} from '../shared/city.panel'
import {
  cityGlobeSunAngles,
  createCityTrafficController,
  createCityTreeSystem,
  isExcludedByCity,
  setTreeEnvironment,
  syncCityGrassWeather
} from '../shared/city-scenery'
import { createGlobeWorld } from '../../shared/globe'
import { changed } from '../../shared/leva-options'
import { DemoWorld, View, mount, useDemoWorld, useHud, useSpec } from '../../shared/r3f-shared'

// threejs-city in React Three Fiber: one <City> on a spherical threejs-biomes world, placed by the settlement planner
// (generatePopulation, then planCities). The `size` control is the class picker: it moves to a settlement of that
// class, farmstead to metropolis; a farm's hay bales and fences are a threejs-props <Props> in the city's frame.
// Every City option is a control (the same panel manifest as city.ts: city.panel.ts lists the few left out, and why),
// and every control is a <City> prop: looks and weather update instantly, layout changes regenerate in place.
const world = createGlobeWorld({ seed: 11 })
const best = demoSites(world)
const population = plannerPopulation(world)

/** A farm's hay bales and pasture fences, in the city's frame-local group. */
function FarmProps({ city }: { city: CityImpl }) {
  const [plan, setPlan] = useState(city.plan)
  useFrame(() => void (city.plan !== plan && setPlan(city.plan)))
  const placements = plan?.farm?.props
  return placements?.length ? createPortal(<Props placements={placements} />, city.local) : null
}

/** Street, park & Plains/Utah outskirts trees/scrub, ambient traffic, hemisphere fill, and grass weather sync. */
function CityScenery({
  city,
  target,
  onReady
}: {
  city: CityImpl | null
  target: readonly [number, number, number]
  onReady?: () => void
}) {
  const { scene, camera } = useThree()
  const demoWorld = useDemoWorld()
  const treeSystem = useMemo(() => createCityTreeSystem(world), [])
  const trafficCtrl = useMemo(() => createCityTrafficController(), [])
  const targetVec = useMemo(() => new THREE.Vector3(), [])
  const lastShadowHalf = useRef(180)
  const lastWeatherKey = useRef('')
  const warmedRiverKey = useRef('')

  useEffect(() => {
    scene.add(treeSystem.group, trafficCtrl.traffic.object)
    return () => {
      treeSystem.dispose()
      trafficCtrl.dispose()
    }
  }, [scene, treeSystem, trafficCtrl])

  useFrame((_, dt) => {
    if (!city) return
    targetVec.set(target[0], target[1], target[2])
    const riverKey = `${target[0].toFixed(0)}|${target[2].toFixed(0)}`
    if (
      demoWorld?.rivers &&
      city.plan &&
      warmedRiverKey.current !== riverKey &&
      camera.position.distanceToSquared(targetVec) < 1e7
    ) {
      camera.updateMatrixWorld()
      demoWorld.rivers.update(0, 1500)
      demoWorld.terrain?.update(120)
      if (demoWorld.rivers.stats.pending === 0) {
        warmedRiverKey.current = riverKey
        onReady?.()
      }
    } else if (demoWorld && !demoWorld.rivers && city.plan && warmedRiverKey.current !== riverKey) {
      warmedRiverKey.current = riverKey
      onReady?.()
    }
    if (treeSystem.sync(city)) demoWorld?.grass?.update(Infinity)
    if (trafficCtrl.sync(city, world)) lastWeatherKey.current = ''

    const camDist = camera.position.distanceTo(targetVec)
    const half = Math.round(THREE.MathUtils.clamp(camDist * 0.65, 90, 700) / 20) * 20
    if (half !== lastShadowHalf.current && demoWorld) {
      lastShadowHalf.current = half
      demoWorld.setShadowExtent(half)
    }

    const sky = demoWorld?.sky ?? null
    const nightLevel = Math.max(city.options.facade.night, sky?.night ?? 0)
    city.uniforms.night.value = nightLevel
    if (demoWorld) {
      demoWorld.renderer.toneMappingExposure = THREE.MathUtils.lerp(0.85, 1.15, sky?.night ?? 0)
    }

    const roadW = city.options.weather.roads
    const wKey = `${roadW.wetness}|${roadW.snow}|${roadW.burn}|${roadW.damage}|${nightLevel.toFixed(2)}`
    if (wKey !== lastWeatherKey.current) {
      lastWeatherKey.current = wKey
      syncCityGrassWeather(demoWorld?.grass, roadW)
      trafficCtrl.traffic.fleet.set({ lights: nightLevel, states: roadW })
    }
    setTreeEnvironment({
      sun: sky?.sun ?? null,
      wetness: roadW.wetness,
      snow: roadW.snow,
      burn: roadW.burn,
      damage: roadW.damage
    })
    trafficCtrl.update(Math.min(0.05, dt), camera, city, camDist)
  })

  return <hemisphereLight args={['#c4dcff', '#5e5545', 0.25 * (1 - (city?.options.facade.night ?? 0) * 0.85)]} />
}

function Scene() {
  // Only the edited controls: the rest stays unset, so each size class's own road and district rules apply (as in city.ts).
  const options = changed(useSpec('City', panels['threejs-city'].City), DEFAULT_CITY) as CityInput
  const site = useMemo(() => best((options.size ?? DEFAULT_CITY.size) as SettlementSize), [options.size])
  const map = useControls('Map', {
    visible: { value: DEFAULT_PLANNER_MAP.visible },
    mode: { value: DEFAULT_PLANNER_MAP.mode, options: PLANNER_MODES },
    hexResolution: { value: DEFAULT_PLANNER_MAP.hexResolution, min: -1, max: 10, step: 1 },
    settlements: { value: DEFAULT_PLANNER_MAP.settlements },
    networks: { value: DEFAULT_PLANNER_MAP.networks }
  })
  useEffect(() => {
    const canvas = document.getElementById('map') as HTMLCanvasElement | null
    if (canvas)
      drawPlannerMap(canvas, world, population, { ...map, mode: map.mode as PlannerMapOptions['mode'] }, [
        site.x,
        site.z
      ])
  }, [map.visible, map.mode, map.hexResolution, map.settlements, map.networks, site])

  const [impl, setImpl] = useState<CityImpl | null>(null)
  const [sceneryReady, setSceneryReady] = useState(false)
  const implRef = useRef<CityImpl | null>(null)
  implRef.current = impl
  useEffect(() => setSceneryReady(false), [site.x, site.z])
  useEffect(() => void Object.assign(window, { city: impl, world }), [impl])

  const r = site.radius
  const y = world.height(site.x, site.z)
  const night = options.facade?.night ?? 0
  const sunAngles = cityGlobeSunAngles(THREE.MathUtils.lerp(15.5, 22.0, night), night)

  useHud(() => {
    const s = impl?.stats
    if (!s?.ready || !sceneryReady) return 'generating…'
    const farm = impl!.plan?.farm
    const crops = farm
      ? `\n${farm.fields.length} fields (${[...new Set(farm.fields.map((f) => f.crop))].join(', ')}) · tractor ${farm.vehicleSpots[0]?.working ? 'working' : 'parked'}`
      : ''
    return `threejs-city · <City> (${impl!.plan?.architecture}, ${impl!.plan?.style})\n${s.buildings} buildings (${s.wfcBuildings} WFC${s.blenderBuildings ? `, ${s.blenderBuildings} Blender` : ''}${s.blenderProps ? ` · ${s.blenderProps} Blender props` : ''}) · ${s.roadKm.toFixed(1)} km roads · ${s.bridges} bridges · pop ≈ ${s.population.toLocaleString()}${crops}\n${s.detailed} at full detail · generated in ${s.generationMs.toFixed(0)} ms`
  })

  return (
    <>
      <DemoWorld
        omit={['trees', 'scatter', 'props', 'vehicles']}
        world={world}
        night={night}
        sunElevation={sunAngles.elevation}
        sunAzimuth={sunAngles.azimuth}
        exposure={0.85}
        weather={options.weather?.roads}
        exclude={(x, z) => isExcludedByCity(implRef.current, world, x, z, false)}
        grass={{
          detail: 'ambient',
          minAltitude: -10_000,
          maxAltitude: 10_000,
          maxDistance: 140,
          tileSize: 25,
          maxBladeHeight: 0.24
        }}
        water={{ prepass: true, riverMaxDistance: Math.min(4500, Math.max(2000, r * 2.4)) }}
        sky={{
          clock: { date: '2026-06-21T15:30:00Z', paused: true },
          shadowDistance: 1200,
          lighting: {
            fog: true,
            fogDensity: 0.00018,
            environment: true,
            environmentIntensity: 0.55,
            environmentThreshold: 2,
            lightDistance: 1200,
            autoExposure: false,
            nightAmbient: 0.18
          },
          skyFog: false
        }}
        target={[site.x, y, site.z]}
        extent={Math.max(180, r * 0.65)}
      >
        <CityScenery city={impl} target={[site.x, y, site.z]} onReady={() => setSceneryReady(true)} />
      </DemoWorld>
      <City
        ref={setImpl}
        world={world}
        origin={world.frame.origin}
        {...mergeOptions(options, siteInput(site))}
        radius={options.radius || r}
      />
      {impl && <FarmProps city={impl} />}
      <View position={[site.x + r * 0.9, y + r * 0.7, site.z + r * 1.1]} target={[site.x, y, site.z]} />
    </>
  )
}

mount(<Scene />, { fov: 50, near: 0.5, far: 350_000 }, { toneMappingExposure: 0.85 })
