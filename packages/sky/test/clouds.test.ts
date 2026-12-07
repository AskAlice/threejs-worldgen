import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLOUD_NOISE_SIZE,
  Clouds,
  bakeCloudNoiseVolume,
  beerPowder,
  cloudDensity,
  cloudPhase,
  cloudShape,
  coverageThreshold,
  dualCloudPhase,
  sunTransmittance
} from '../src/clouds.ts'

test('cloud shape: flat base that thins into a rounded top', () => {
  assert.equal(cloudShape(0), 0)
  assert.ok(cloudShape(0.03) > 0.5) // sharp base, not a soft fade
  assert.ok(cloudShape(0.5) > cloudShape(0.8))
  assert.ok(cloudShape(0.8) > cloudShape(0.95))
  assert.equal(cloudShape(1), 0)
})

test('cloud density falls with height and rises with coverage', () => {
  const n = 0.6
  const dense = coverageThreshold(0.8) // more coverage = lower threshold
  const sparse = coverageThreshold(0.2)
  assert.ok(dense < sparse)
  assert.ok(cloudDensity(n, dense, 0.2) > cloudDensity(n, sparse, 0.2))
  assert.ok(cloudDensity(n, dense, 0.2) > cloudDensity(n, dense, 0.7))
  assert.ok(cloudDensity(n, dense, 0.7) > cloudDensity(n, dense, 0.95))
  assert.equal(cloudDensity(0.3, dense, 0.2), 0) // clear sky
})

test('cloud phase peaks forward', () => {
  const forward = cloudPhase(1),
    side = cloudPhase(0),
    back = cloudPhase(-1)
  assert.ok(forward > side)
  assert.ok(side > back)
  assert.ok(forward > 10 * side)
})

test('sun transmittance falls from the top of the deck to its base', () => {
  const density = (h: number) => 0.2 + 0.8 * h
  const opts = { density, elevation: 0.6 }
  const low = shadow(0.05, opts)
  const mid = shadow(0.5, opts)
  const high = shadow(0.9, opts)
  assert.ok(high > mid && mid > low, 'higher in the cloud is brighter')
  assert.ok(high / low > 5, 'the base is visibly darker than the top')
})

test('the sun march spans the whole slab above the sample', () => {
  // Four taps from the base must reach the top: transmittance = exp(-extinction * depth).
  const depth = 2800,
    extinction = 0.0035
  const t = sunTransmittance(0, () => 1, { depth, extinction, taps: 4 })
  assert.ok(Math.abs(t - Math.exp(-extinction * depth)) < 1e-9)
})

/** Transmittance from fractional height `f`, normalised so the test reads in one place. */
function shadow(f: number, o: { density: (h: number) => number; elevation: number }): number {
  return sunTransmittance(f, o.density, { depth: 1200, extinction: 0.004, sunUp: o.elevation, taps: 4 })
}

test('3D Perlin–Worley cloud volume is deterministic, seeded and toroidally tileable', () => {
  const N = 32
  const a = bakeCloudNoiseVolume(N, 7)
  const b = bakeCloudNoiseVolume(N, 7)
  const c = bakeCloudNoiseVolume(N, 99)
  assert.equal(a.length, N * N * N * 4)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
  const idx = (x: number, y: number, z: number) => (((z % N) * N + (y % N)) * N + (x % N)) * 4
  let maxEdgeJump = 0
  let maxInteriorJump = 0
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      maxEdgeJump = Math.max(
        maxEdgeJump,
        Math.abs(a[idx(N - 1, i, j)] - a[idx(0, i, j)]),
        Math.abs(a[idx(i, N - 1, j)] - a[idx(i, 0, j)]),
        Math.abs(a[idx(i, j, N - 1)] - a[idx(i, j, 0)])
      )
      maxInteriorJump = Math.max(
        maxInteriorJump,
        Math.abs(a[idx(8, i, j)] - a[idx(9, i, j)]),
        Math.abs(a[idx(i, 8, j)] - a[idx(i, 9, j)]),
        Math.abs(a[idx(i, j, 8)] - a[idx(i, j, 9)])
      )
    }
  }
  assert.ok(maxEdgeJump <= maxInteriorJump + 8, `boundary jump ${maxEdgeJump} vs interior ${maxInteriorJump}`)
})

test('dual-lobe HG phase and Beer–Powder multiple-scattering curves behave physically', () => {
  const fwd = dualCloudPhase(1, 0.78, -0.25)
  const side = dualCloudPhase(0, 0.78, -0.25)
  const back = dualCloudPhase(-1, 0.78, -0.25)
  assert.ok(fwd > side * 10, `strong forward silver lining ${fwd} vs ${side}`)
  assert.ok(back > side, `secondary backscatter lobe ${back} > ${side}`)
  // Beer–Powder starts at 0, peaks at intermediate optical depth (~0.55 / extinction), then decays.
  assert.equal(beerPowder(0, 1), 0)
  assert.ok(beerPowder(0.55, 1) > beerPowder(0.05, 1))
  assert.ok(beerPowder(0.55, 1) > beerPowder(5, 1))
})

test('Clouds constructs cleanly in Node and exposes 3D noise texture & transmittance', () => {
  const clouds = new Clouds({ coverage: 0.99, seed: 3 })
  assert.ok(clouds.noiseTexture.isData3DTexture)
  assert.equal(clouds.noiseTexture.generateMipmaps, false)
  assert.ok(CLOUD_NOISE_SIZE >= 128)
  assert.ok(clouds.transmittanceAt(0, 0, 0, 1) < 1, 'high coverage dims direct sunlight')
  clouds.set({ enabled: false })
  assert.equal(clouds.transmittanceAt(0, 0, 0, 1), 1)
  clouds.dispose()
})

test('Clouds wraps J2000 wind UVs modulo 50 and toggles orbital renderOrder above deck', () => {
  const clouds = new Clouds({ coverage: 0.4, wind: [6, 1.5] })
  const light = {
    sun: [1, 1, 1] as [number, number, number],
    moon: [0, 0, 0] as [number, number, number],
    ambient: [0.3, 0.4, 0.5] as [number, number, number],
    haze: [0.6, 0.7, 0.8] as [number, number, number],
    hazeFade: 1
  }
  const identityMat: [number, number, number, number, number, number, number, number, number] = [
    1, 0, 0, 0, 1, 0, 0, 0, 1
  ]
  clouds.update(
    {
      frame: 'local',
      time: 8.4e8,
      planetRadius: 120_000,
      cameraToPlanet: [0, 120_050, 0],
      sunDirection: [0, 1, 0],
      bodyMatrix: identityMat,
      latitude: 90,
      longitude: 0
    } as never,
    [0, 50, 0],
    light,
    1
  )
  const w = clouds.uniforms.wind.value
  const cw = clouds.uniforms.cirrusWind.value
  const off = clouds.uniforms.offset.value
  assert.ok(w.x >= 0 && w.x < 50 && w.z >= 0 && w.z < 50, `wrapped wind ${w.x}, ${w.z}`)
  assert.ok(cw.x >= 0 && cw.x < 50 && cw.z >= 0 && cw.z < 50, `wrapped cirrusWind ${cw.x}, ${cw.z}`)
  assert.ok(off.x >= 0 && off.x < 50 && off.y >= 0 && off.y < 50 && off.z >= 0 && off.z < 50)
  assert.equal(clouds.object.renderOrder, -999)
  assert.equal((clouds.object.material as { depthTest: boolean }).depthTest, true)

  clouds.update(
    {
      frame: 'local',
      time: 8.4e8,
      planetRadius: 120_000,
      cameraToPlanet: [0, 200_000, 0],
      sunDirection: [0, 1, 0],
      bodyMatrix: identityMat,
      latitude: 90,
      longitude: 0
    } as never,
    [0, 80_000, 0],
    light,
    1
  )
  assert.equal(clouds.object.renderOrder, 2)
  assert.equal((clouds.object.material as { depthTest: boolean }).depthTest, false)
  clouds.dispose()
})
