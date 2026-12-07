import { useEffect, useMemo, useState } from 'react'
import { createPortal, useFrame } from '@react-three/fiber'
import { useControls } from 'leva'
import { World } from 'threejs-biomes'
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
import { createGlobeWorld } from '../../shared/globe'
import { changed } from '../../shared/leva-options'
import { DemoWorld, View, mount, useHud, useSpec } from '../../shared/r3f-shared'

// threejs-city in React Three Fiber: one <City> on a spherical threejs-biomes world, placed by the settlement planner
// (generatePopulation, then planCities). The `size` control is the class picker: it moves to a settlement of that
// class, farmstead to metropolis; a farm's hay bales and fences are a threejs-props <Props> in the city's frame.
// Every City option is a control (the same panel manifest as city.ts: city.panel.ts lists the few left out, and why),
// and every control is a <City> prop: looks and weather update instantly, layout changes regenerate in place.
const world = createGlobeWorld({ seed: 11 })
const best = demoSites(world)
const population = plannerPopulation(world)

/** A farm's hay bales and pasture fences, in the city's frame-local group (its tractor spot waits for threejs-vehicles). */
function FarmProps({ city }: { city: CityImpl }) {
  const [plan, setPlan] = useState(city.plan)
  useFrame(() => void (city.plan !== plan && setPlan(city.plan)))
  const placements = plan?.farm?.props
  return placements?.length ? createPortal(<Props placements={placements} />, city.local) : null
}

function Scene() {
  // Only the edited controls: the rest stays unset, so each size class's own road and district rules apply (as in city.ts).
  const options = changed(useSpec('City', panels['threejs-city'].City), DEFAULT_CITY) as CityInput
  const site = useMemo(() => best((options.size ?? DEFAULT_CITY.size) as SettlementSize), [options.size])
  // The settlement planner's hex map (bottom-left): same world, same population that picked `site` (marked on it).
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
  useEffect(() => void Object.assign(window, { city: impl, world }), [impl]) // for the console
  const r = site.radius
  const y = world.height(site.x, site.z)
  useHud(() => {
    const s = impl?.stats
    if (!s?.ready) return 'generating…'
    const farm = impl!.plan?.farm
    const crops = farm
      ? `\n${farm.fields.length} fields (${[...new Set(farm.fields.map((f) => f.crop))].join(', ')}) · tractor ${farm.vehicleSpots[0]?.working ? 'working' : 'parked'}`
      : ''
    return `threejs-city · <City> (${impl!.plan?.architecture}, ${impl!.plan?.style})\n${s.buildings} buildings (${s.wfcBuildings} WFC${s.blenderBuildings ? `, ${s.blenderBuildings} Blender` : ''}${s.blenderProps ? ` · ${s.blenderProps} Blender props` : ''}) · ${s.roadKm.toFixed(1)} km roads · ${s.bridges} bridges · pop ≈ ${s.population.toLocaleString()}${crops}\n${s.detailed} at full detail · generated in ${s.generationMs.toFixed(0)} ms`
  })

  return (
    <>
      <DemoWorld
        omit={['props', 'vehicles']}
        world={world}
        night={options.facade?.night ?? 0}
        weather={options.weather?.roads}
        water={{ riverMaxDistance: Math.min(4500, Math.max(2000, r * 2.4)) }}
        clearCenter={[site.x, site.z]}
        clearRadius={r + 45}
        target={[site.x, y, site.z]}
        extent={Math.max(300, r * 1.2)}
      />
      {/* The site's centre, radius and farm road; radius 0 (the default) = the site's own radius, as in city.ts */}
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

mount(<Scene />, { fov: 50, near: 0.5, far: 350_000 })
