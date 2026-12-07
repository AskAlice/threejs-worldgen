import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BIOMES, World, createSample, earthLike } from '../src/index.ts'

test('BIOMES includes Utah and Great Plains flora across matching ecological scatter tables', () => {
  assert.equal(BIOMES.length, 20)
  const byId = new Map(BIOMES.map((b) => [b.id, b]))
  assert.equal(byId.size, 20, 'unique biome ids')

  const scatterOf = (id: string) => {
    const biome = byId.get(id)
    assert.ok(biome, `biome ${id} exists`)
    return new Set(biome.scatter.map((entry) => entry.species))
  }

  for (const sp of ['pinyon', 'juniper', 'scrubOak', 'sagebrush', 'rabbitbrush', 'creosote', 'yucca', 'bunchgrass']) {
    assert.ok(scatterOf('badlands').has(sp), `badlands includes ${sp}`)
  }
  for (const sp of [
    'sagebrush',
    'rabbitbrush',
    'bunchgrass',
    'savannahGrass',
    'juniper',
    'pinyon',
    'scrubOak',
    'cottonwood'
  ]) {
    assert.ok(scatterOf('steppe').has(sp), `steppe includes ${sp}`)
  }
  for (const sp of ['cottonwood', 'savannahGrass', 'bunchgrass', 'rabbitbrush', 'scrubOak']) {
    assert.ok(scatterOf('grassland').has(sp), `grassland includes ${sp}`)
  }
  for (const sp of ['creosote', 'yucca', 'sagebrush', 'bunchgrass']) {
    assert.ok(scatterOf('desert').has(sp), `desert includes ${sp}`)
  }
  assert.ok(scatterOf('savanna').has('savannahGrass'), 'savanna includes savannahGrass')
  assert.ok(scatterOf('wetland').has('cottonwood'), 'wetland includes riparian cottonwood')
  assert.ok(scatterOf('deciduousForest').has('cottonwood'), 'deciduousForest includes cottonwood')
  assert.ok(scatterOf('mediterranean').has('scrubOak') && scatterOf('mediterranean').has('juniper'))
  assert.ok(scatterOf('alpineMeadow').has('bunchgrass') && scatterOf('tundra').has('bunchgrass'))

  for (const biome of BIOMES) {
    for (const entry of biome.scatter) {
      assert.ok(entry.spacing > 0 && Number.isFinite(entry.spacing), `${biome.id}.${entry.species} valid spacing`)
      assert.ok(entry.probability > 0 && entry.probability <= 1, `${biome.id}.${entry.species} valid probability`)
      assert.ok(entry.cluster >= 0 && entry.cluster <= 1, `${biome.id}.${entry.species} valid cluster`)
    }
  }
})

test('World.sampleAt tapers coastal river waterLevel smoothly into sea without a +0.4 m shelf', () => {
  const world = new World({ seed: 1 })
  const uncarved = new World({ seed: 1, rivers: { enabled: false } })
  const sea = world.options.seaLevel
  const s = createSample()
  const sUncarved = createSample()

  // Previously perched coastal beach / ocean river points must no longer jump to sea + 0.4.
  for (const [px, pz] of [
    [-8480, -6960],
    [-8460, -6960],
    [-8440, -6960],
    [-11720, -2960],
    [-7320, 6760]
  ]) {
    world.sampleAt(px, 0, pz, s)
    if (!Number.isNaN(s.waterLevel)) {
      assert.ok(
        s.waterLevel <= sea + 0.08,
        `coastal spot (${px}, ${pz}) waterLevel ${s.waterLevel.toFixed(3)} near sea ${sea} (elev ${s.elevation.toFixed(3)})`
      )
    }
  }

  // Scan across seed 1: coastal rivers (where uncarved terrain is <= sea + 0.5 m) never perch >= +0.35 m
  // above sea level, while upstream rivers inland remain visibly watered above sea level.
  let inlandRiverWet = 0
  let coastalPerched = 0
  for (let x = -10_000; x <= 10_000; x += 80) {
    for (let z = -10_000; z <= 10_000; z += 80) {
      world.sampleAt(x, 0, z, s)
      if (s.river > 0.02 && !Number.isNaN(s.waterLevel)) {
        uncarved.sampleAt(x, 0, z, sUncarved)
        if (sUncarved.elevation <= sea + 0.5) {
          if (s.waterLevel > sea + 0.35) coastalPerched++
        } else if (sUncarved.elevation >= sea + 5 && s.waterLevel > sea + 0.4) {
          inlandRiverWet++
        }
      }
    }
  }
  assert.equal(coastalPerched, 0, 'no river surface perched >= +0.35 m above sea along coastal flats/shorelines')
  assert.ok(inlandRiverWet > 200, `upstream rivers stay well watered inland (${inlandRiverWet} samples)`)

  // Verify the same smooth coastal transition on spherical earthLike terrain and non-zero seaLevel.
  const shiftedSea = new World({ seed: 1, seaLevel: 15 })
  shiftedSea.sampleAt(-8440, 0, -6960, s)
  assert.ok(Number.isNaN(s.waterLevel) || s.waterLevel <= 15.05, 'non-zero seaLevel tapers relative to sea')

  const planet = new World(earthLike({ seed: 7, radius: 60_000 }))
  const f = planet.frameAt(-16, 32)
  const mouthLevels: number[] = []
  for (const dz of [850, 900, 950, 1000, 1050]) {
    const p = f.basePoint(-150, dz)
    planet.sampleAt(p[0], p[1], p[2], s)
    assert.ok(!Number.isNaN(s.waterLevel), `planet river mouth dz=${dz} has water`)
    mouthLevels.push(s.waterLevel)
  }
  for (let i = 1; i < mouthLevels.length; i++) {
    assert.ok(mouthLevels[i] < mouthLevels[i - 1], `planet river mouth descends monotonically (${mouthLevels})`)
  }
  assert.ok(
    mouthLevels[mouthLevels.length - 1] <= planet.options.seaLevel + 0.2,
    `planet coastal river mouth waterLevel (${mouthLevels[mouthLevels.length - 1]}) tapers near sea`
  )
})
