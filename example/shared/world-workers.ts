import { WorldWorkers } from 'threejs-biomes'
import TerrainWorker from 'threejs-biomes/worker?worker'

let pool: WorldWorkers | undefined

/**
 * The page's one world worker pool (terrain chunks, planet map bands, …), started on first use; `undefined` where Web
 * Workers are missing, so systems fall back to the main thread.
 */
export function worldWorkers(): WorldWorkers | undefined {
  if (typeof Worker === 'undefined') return undefined
  pool ??= new WorldWorkers({ createWorker: () => new TerrainWorker() })
  return pool
}
