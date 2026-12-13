import { CoverLattice, type World, type WorldSample, type WorldWorkers } from 'threejs-biomes'

/** Cover tiles are kept this far beyond the scatter's reach around the camera (they are 1 km wide). */
const COVER_MARGIN = 400

/**
 * The world's cover field around the camera: 16 m lattice tiles built on `pool` (the page's `worldWorkers()`; in place
 * without one), read bilinearly (computed on this thread, to the same values, only where a tile has not arrived yet).
 */
export function createCoverReader(world: World, pool?: WorldWorkers) {
  const lattice = new CoverLattice({ world, pool })
  let lastX = NaN
  let lastZ = NaN
  let last = Promise.resolve()
  return {
    at: (x: number, z: number): number => lattice.sample(x, z),
    /** Keeps the tiles within `reach` (+ a margin) of (x, z) built; cheap every frame. Resolves once they are. */
    follow(x: number, z: number, reach: number): Promise<void> {
      if (Math.hypot(x - lastX, z - lastZ) < 64) return last
      lastX = x
      lastZ = z
      last = lattice.request(x, z, reach + COVER_MARGIN)
      return last
    },
    dispose: () => lattice.dispose()
  }
}
export type CoverReader = ReturnType<typeof createCoverReader>

/** Biome trees a page may not build, drawn as the first of these it does until common 126 places them. */
const STAND_IN: Record<string, readonly string[]> = {
  maple: ['beech', 'oak'],
  beech: ['oak'],
  fir: ['spruce'],
  pine: ['spruce'],
  redwood: ['spruce'],
  olive: ['scrubOak'],
  cypress: ['juniper']
}

/** Per biome: each of the page's `trees` share of that biome's trees (its scatter-table probabilities, as ratios). */
function canopyMix(world: World, trees: ReadonlySet<string>): Map<string, number>[] {
  return world.options.biomes.map((b) => {
    const mix = new Map<string, number>()
    let total = 0
    for (const e of b.scatter) {
      const name = trees.has(e.species) ? e.species : STAND_IN[e.species]?.find((t) => trees.has(t))
      if (!name) continue
      mix.set(name, (mix.get(name) ?? 0) + e.probability)
      total += e.probability
    }
    for (const [k, v] of mix) mix.set(k, v / total)
    return mix
  })
}

/**
 * Tree density from the cover field: `cover(x, z)` split between the page's `trees` in the proportions of the biomes
 * at a point, so a scatter group whose species have `density` 1 places as many trees as the cover asks for. Biomes
 * whose trees the page does not build (palms, acacias, …) leave their share to the others at that point. `trees`
 * (returned) holds the trees some biome grows; give the rest (shrubs, understory, rocks) their own rules.
 */
export function createCanopyDensity(world: World, trees: Iterable<string>, cover: (x: number, z: number) => number) {
  const mixes = canopyMix(world, new Set(trees))
  return {
    trees: new Set(mixes.flatMap((m) => [...m.keys()])) as ReadonlySet<string>,
    /** `name`'s density at (x, z), where `sample` is the world's sample there. */
    density(name: string, x: number, z: number, sample: WorldSample): number {
      let share = 0
      let wooded = 0
      for (let k = 0; k < sample.count; k++) {
        const mix = mixes[sample.biomes[k]]
        if (!mix?.size) continue
        wooded += sample.weights[k]
        share += sample.weights[k] * (mix.get(name) ?? 0)
      }
      return share > 0 ? (cover(x, z) * share) / wooded : 0
    }
  }
}
