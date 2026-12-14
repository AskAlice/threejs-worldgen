/**
 * Streams instanced objects (trees, rocks, plants) over terrain in camera-centred tiles: seamless blue-noise placement,
 * density / slope / height / clumping rules, pooled levels of detail and octahedral impostors. WebGPU (TSL).
 *
 * @module threejs-scatter
 */
export { Scatter, disposeLayers, resolveLayer } from './scatter.ts'
export type {
  ScatterInput,
  ScatterInstance,
  ScatterLayer,
  ScatterLayerInput,
  ScatterLOD,
  ScatterOptions,
  ScatterSettings,
  ScatterStats
} from './scatter.ts'
export {
  DEFAULT_PLACEMENT,
  INSTANCE_STRIDE,
  buildTileHeights,
  clusterFactor,
  groupSeed,
  placeTile
} from './placement.ts'
export type { DensityFn, PlacementRules, RuleSpec, ScatterCluster } from './placement.ts'
export { SCATTER_TILE_JOB, buildScatterTile, resolveDensities, resolveRule, scatterJobs } from './jobs.ts'
export type { ScatterPool, ScatterRule, ScatterRules, ScatterTileJob } from './jobs.ts'
export { poissonDisk } from './poisson.ts'
export { selectLod } from './lod.ts'
export { directionToFrame, frameDirection, octDecode, octEncode } from './octahedral.ts'
export type { Vec3Tuple } from './octahedral.ts'
export { DEFAULT_IMPOSTOR, bakeImpostor, enableAlphaToCoverage, impostorBounds } from './impostor.ts'
export type { Impostor, ImpostorOptions, ImpostorPixels, ImpostorSurface } from './impostor.ts'
export {
  IMPOSTOR_BAKE_VERSION,
  createLazyImpostor,
  impostorCacheKey,
  impostorStats,
  indexedDBImpostorCache,
  requestAllImpostors,
  requestImpostor
} from './impostor-cache.ts'
export type { ImpostorCache, ImpostorSource, LazyImpostorOptions } from './impostor-cache.ts'
export { fbm2, hash, hashString, mulberry32, valueNoise2 } from './random.ts'
export { scatterFadeMask, scatterParamsNode } from './nodes.ts'
