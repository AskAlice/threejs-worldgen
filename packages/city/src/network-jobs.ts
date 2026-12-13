import { jobKind, sharedWorld, type JobHandler, type World } from 'threejs-biomes'
import type { PropPlacement } from 'threejs-props'
import { corridorPylons, corridorRibbons, type CorridorDrawOptions, type CorridorRibbons } from './network-draw.ts'
import { NetworkRegions, type RegionNetwork } from './network-regions.ts'
import { seedOf, type PopulationInput } from './population-model.ts'

/** Request of {@link NETWORK_JOB}: one region or trunk tile of the settlement network. */
export interface NetworkJob {
  /** Key the world is shared under (`pool.share(key, { options, version })`, see `SharedWorld`). */
  world: string
  /** Population settings (seed, densities, network). */
  population: PopulationInput
  /** `'local'` region or `'trunk'` tile. */
  level: 'local' | 'trunk'
  /** H3 cell of the region or tile. */
  region: string
  /** Also build ribbons and pylons for the links this region draws (each link is drawn by its `from` end's). */
  draw?: CorridorDrawOptions
}

/** Result of {@link NETWORK_JOB}: the region, plus its ribbons (buffers transferred) and pylons when asked. */
export interface NetworkJobResult extends RegionNetwork {
  /** Ribbons of the links this region draws. */
  ribbons?: CorridorRibbons
  /** Pylons of the power lines this region draws. */
  pylons?: PropPlacement[]
}

/** Builds one region or trunk tile of the settlement network in a worker (`NetworkRegions`). */
export const NETWORK_JOB = jobKind<NetworkJob, NetworkJobResult>('city.network')

// One engine per world and settings: its caches (sites, ground, routes) serve every job after the first.
const engines = new WeakMap<World, Map<string, NetworkRegions>>()

/** The engine for a world and settings, made once per worker. */
export function networkFor(world: World, population: PopulationInput): NetworkRegions {
  let byKey = engines.get(world)
  if (!byKey) engines.set(world, (byKey = new Map()))
  const key = JSON.stringify(population)
  let engine = byKey.get(key)
  if (!engine) byKey.set(key, (engine = new NetworkRegions(world, population)))
  return engine
}

/** Builds a {@link NetworkJob} (what the worker runs; also usable on the main thread). */
export function runNetworkJob(world: World, job: NetworkJob): NetworkJobResult {
  const engine = networkFor(world, job.population)
  const region = job.level === 'local' ? engine.region(job.region) : engine.trunk(job.region)
  if (!job.draw) return region
  const own = new Set(region.settlements.map((s) => s.cell))
  const drawn = region.links.filter((l) => own.has(l.from))
  const frame = engine.grid.frame
  return {
    ...region,
    ribbons: corridorRibbons(drawn, frame, job.draw),
    pylons: corridorPylons(drawn, world, frame, seedOf(engine.options.seed), job.draw)
  }
}

/** The handlers `threejs-city/worker` serves on top of `threejs-biomes`' (spread them into your own worker's). */
export const cityJobs: Record<string, JobHandler> = {
  [NETWORK_JOB]: (job: NetworkJob, shared) => {
    const result = runNetworkJob(sharedWorld(shared, job.world), job)
    const r = result.ribbons
    const transfer = r ? [r.position.buffer, r.normal.buffer, r.uv.buffer, r.kind.buffer, r.index.buffer] : []
    return { result, transfer }
  }
}
