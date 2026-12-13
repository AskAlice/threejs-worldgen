/**
 * Web Worker entry for the shared world worker pool with settlement networks: serves `threejs-biomes`' jobs (terrain
 * chunks, planet map bands) and `threejs-city`'s (network regions). Use it in place of `threejs-biomes/worker`, e.g.
 * with Vite:
 *
 * ```ts
 * import WorldWorker from 'threejs-city/worker?worker'
 * const pool = new WorldWorkers({ createWorker: () => new WorldWorker() })
 * ```
 *
 * @module threejs-city/worker
 */
import { biomesJobs, serveJobs, type JobPort } from 'threejs-biomes'
import { cityJobs } from './network-jobs.ts'

serveJobs({ ...biomesJobs, ...cityJobs }, self as unknown as JobPort)
