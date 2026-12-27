import assert from 'node:assert/strict'
import test from 'node:test'
import { creekLocal, createCreekSample, creekSegments, SEGMENT_STRIDE, World, type WorldInput } from 'threejs-biomes'
import {
  corridorRibbons,
  creekNear,
  creekWater,
  DEFAULT_CORRIDOR_DRAW,
  linkCrossings,
  NetworkRegions,
  raisedOver,
  type Crossing,
  type CrossingType,
  type DrawnKind,
  type NetworkLink
} from '../src/index.ts'

// The demo globe of `createDemoWorld` with creeks on, as the scatter pages draw it.
const INPUT: WorldInput = {
  seed: 11,
  surface: 'sphere',
  radius: 120_000,
  origin: [90, 0],
  climate: { poleTemperature: 16, equatorTemperature: 28, hadleyBelts: 0 },
  seaLevel: -12,
  continents: { landBias: 0.22 },
  creeks: { enabled: true }
}
const world = new World(INPUT)
const network = new NetworkRegions(world, { seed: 11 })
const frame = network.grid.frame
const draw = DEFAULT_CORRIDOR_DRAW
/** The test area: this far around the start, metres. */
const AREA = 6000

// Every drawn link of the start's region and trunk tile, cut to the test area (a crossing depends only on the points
// of its link near it, so a cut link crosses the same creeks there).
function areaLinks(): NetworkLink[] {
  const all = network.linksNear(0, 0)
  const out: NetworkLink[] = []
  for (const l of all) {
    if (l.type === 'powerline') continue
    let run: [number, number][] = []
    const flush = () => {
      if (run.length > 1) out.push({ ...l, key: `${l.key}#${out.length}`, points: run, length: 0 })
      run = []
    }
    for (const p of l.points) {
      if (Math.hypot(p[0], p[1]) < AREA) run.push(p)
      else flush()
    }
    flush()
  }
  return out
}

const links = areaLinks()
const crossings = links.map((l) => linkCrossings(l, world, frame, draw.surface[l.type as DrawnKind], draw.crossings))
const ribbons = corridorRibbons(
  links,
  frame,
  draw,
  (_, i) => crossings[i],
  (x, z) => creekWater(world, frame, x, z)
)

/** Corridor kind of each ribbon vertex's `kind` (its whole part). */
const KINDS: DrawnKind[] = ['highway', 'road', 'track', 'rail']

/** The rule, written out: wide creeks get bridges; narrower ones fords under tracks and culverts under the rest. */
function expected(kind: DrawnKind, width: number): CrossingType {
  return width >= draw.crossings.bridgeWidth ? 'bridge' : kind === 'track' ? 'ford' : 'culvert'
}

test('every corridor–creek crossing in the test area gets a crossing, chosen by kind and creek size', () => {
  const c = createCreekSample()
  const count: Record<string, number> = {}
  let found = 0
  for (let i = 0; i < links.length; i++) {
    const l = links[i]
    for (const x of crossings[i]) {
      // (A track's small creek under another crossing's ramp gets a culvert: the track is raised over it already.)
      const raised = x.kind === 'track' && raisedOver(crossings[i], x, draw.crossings.grade.track) > -Infinity
      const rule = raised && x.type === 'culvert' ? 'culvert' : expected(l.type as DrawnKind, x.width)
      assert.equal(x.type, rule, `${x.link} at ${x.x.toFixed(0)},${x.z.toFixed(0)}`)
      count[`${x.kind}/${x.type}`] = (count[`${x.kind}/${x.type}`] ?? 0) + 1
    }
    // Walk the centre line every 0.5 m: wherever it is in a creek's channel, a crossing of this link covers it.
    const pts = l.points
    let along = 0
    let inside = -1
    for (let k = 1; k < pts.length; k++) {
      const [ax, az] = pts[k - 1],
        [bx, bz] = pts[k]
      const len = Math.hypot(bx - ax, bz - az)
      const n = Math.max(1, Math.ceil(len / 0.5))
      for (let j = 0; j < n; j++) {
        const s = along + (len * j) / n
        creekNear(world, frame, ax + ((bx - ax) * j) / n, az + ((bz - az) * j) / n, c)
        const wet = c.distance < c.width / 2
        if (wet && inside < 0) inside = s
        if (!wet && inside >= 0) {
          const mid = (inside + s) / 2
          found++
          assert.ok(
            crossings[i].some((x) => Math.abs(mid - x.along) <= x.half),
            `${l.key}: centre line in a creek at ${mid.toFixed(1)} m with no crossing there`
          )
          inside = -1
        }
      }
      along += len
    }
  }
  const total = crossings.flat().length
  assert.ok(found >= 20, `expected creek crossings in the test area, found ${found}`)
  assert.ok(total >= found * 0.8, `${total} crossings for ${found} channel runs`)
  for (const type of ['ford', 'culvert', 'bridge'])
    assert.ok(
      Object.keys(count).some((k) => k.endsWith(`/${type}`)),
      `no ${type} in ${JSON.stringify(count)}`
    )

  // Every kind over a narrow and a wide creek: a straight link across one creek point of each size near the start.
  const segs = [0, 1, -1].flatMap((tz) => [0, 1, -1].map((tx) => creekSegments(world, tx, tz)))
  const pick = (wide: boolean) => {
    for (const s of segs)
      for (let o = 0; o < s.length; o += SEGMENT_STRIDE) {
        const w = s[o + 5]
        if (wide ? w >= draw.crossings.bridgeWidth + 0.05 : w < 1.2) return s.subarray(o, o + 8)
      }
    throw new Error('no creek point of that size')
  }
  for (const wide of [false, true]) {
    const [px, pz, tx, tz] = pick(wide)
    for (const kind of ['highway', 'road', 'track', 'rail'] as const) {
      const link: NetworkLink = {
        key: kind,
        type: kind,
        from: 'a',
        to: 'b',
        points: [
          [px + tz * 40, pz - tx * 40],
          [px - tz * 40, pz + tx * 40]
        ],
        length: 80
      }
      const got = linkCrossings(link, world, frame, draw.surface[kind], draw.crossings)
      assert.ok(got.length >= 1, `${kind} across a ${wide ? 'wide' : 'narrow'} creek: no crossing`)
      const x = got.reduce((a, b) => (Math.abs(a.along - 40) < Math.abs(b.along - 40) ? a : b))
      assert.equal(x.type, expected(kind, x.width), `${kind} over a ${x.width.toFixed(2)} m creek`)
    }
  }
})

test('roads stay above the water at every crossing, and bridges stand on the ground at both ends', () => {
  const o = draw.crossings
  const all: Crossing[] = crossings.flat()
  for (const x of all) {
    if (x.type === 'bridge') assert.ok(x.height - o.deck >= x.surface + o.clearance - 1e-9, `deck of ${x.link}`)
    else if (x.type === 'culvert') assert.ok(x.height >= x.bed + x.pipe + o.cover - 1e-9, `culvert of ${x.link}`)
    else assert.ok(x.height > x.bed, `ford of ${x.link}`)
  }
  // No drawn surface vertex lies under a creek's water: fords at it, everything else well above.
  const c = createCreekSample()
  // Crossing plans and creekNear use base-sphere coordinates. Recover them independently
  // from each rendered vertex before comparing the road and the water.
  const p = Float64Array.from(ribbons.position)
  const r = world.options.radius
  for (let i = 0; i < p.length; i += 3) {
    const shell = Math.hypot(p[i], r + p[i + 1], p[i + 2])
    p[i] *= r / shell
    p[i + 2] *= r / shell
    p[i + 1] = frame.localHeight(p[i], p[i + 2], shell - r)
  }
  const kind = ribbons.kind
  let over = 0
  let fordLift = 0
  for (let v = 0; v < kind.length; v++) {
    if (kind[v] >= 3.5) continue // embankments and structures
    const x = p[v * 3],
      y = p[v * 3 + 1],
      z = p[v * 3 + 2]
    creekNear(world, frame, x, z, c)
    if (!(c.distance < c.width / 2)) continue
    over++
    const water = frame.localHeight(x, z, c.surface)
    // Through a ford the track is at the water; over a culvert or bridge well above it.
    const own = KINDS[Math.floor(kind[v])]
    let near: Crossing | undefined
    for (const k of all) {
      const d = Math.hypot(k.x - x, k.z - z)
      if (
        k.kind === own &&
        d <= k.half + draw.surface[k.kind] / 2 &&
        // on its level stretch (past it the ramps come down to the ground, or the water a creek beside the link)
        Math.abs((x - k.x) * k.dirX + (z - k.z) * k.dirZ) <= k.half &&
        !(near && d >= Math.hypot(near.x - x, near.z - z))
      )
        near = k
    }
    const ford = near?.type === 'ford'
    assert.ok(
      y >= water + (near && !ford ? 0.3 : 0),
      `vertex at ${x.toFixed(1)},${z.toFixed(1)}: ${y.toFixed(2)} vs water ${water.toFixed(2)}`
    )
    // ...and a ford's track lies on the water, not lifted over the channel on a steep creek.
    if (ford) fordLift = Math.max(fordLift, y - water)
  }
  assert.ok(over >= 20, `expected ribbon vertices over channels, found ${over}`)
  // (A ford's surface is a plane: on a creek that steps down under it, the track clears the top of the step.)
  assert.ok(fordLift < 0.8, `a ford's track is ${fordLift.toFixed(2)} m above its water`)
  // Each bridge's abutments go into the ground at both ends of its span.
  for (const x of all) {
    if (x.type !== 'bridge') continue
    for (const e of [-1, 1]) {
      const ax = x.x + x.dirX * e * x.half,
        az = x.z + x.dirZ * e * x.half
      let buried = 0
      for (let v = 0; v < kind.length; v++) {
        if (Math.abs(kind[v] - 5) > 0.01) continue
        if (Math.hypot(p[v * 3] - ax, p[v * 3 + 2] - az) > draw.surface[x.kind] / 2 + 2) continue
        if (p[v * 3 + 1] <= frame.height(p[v * 3], p[v * 3 + 2]) - 0.2) buried++
      }
      assert.ok(buried >= 2, `bridge of ${x.link} floats at its ${e < 0 ? 'near' : 'far'} end`)
    }
  }
})

test('crossings are the same on a fresh world, links taken in the opposite order', () => {
  const fresh = new World(INPUT)
  const f = new NetworkRegions(fresh, { seed: 11 }).grid.frame
  const again = [...links]
    .reverse()
    .map((l) => linkCrossings(l, fresh, f, draw.surface[l.type as DrawnKind], draw.crossings))
    .reverse()
  assert.deepEqual(again, crossings)
  const water = (x: number, z: number) => creekWater(fresh, f, x, z)
  assert.deepEqual(corridorRibbons(links, f, draw, (_, i) => again[i], water).position, ribbons.position)
})

test('corridor surfaces clear every pond square within 6 km of the start (city 65)', () => {
  const { position: p, kind } = ribbons
  const radius = world.options.radius
  const local: [number, number] = [0, 0]
  let ponds = 0
  for (let v = 0; v < kind.length; v++) {
    if (kind[v] >= 3.5) continue
    const i = v * 3
    const shell = Math.hypot(p[i], radius + p[i + 1], p[i + 2])
    const base = frame.basePoint((p[i] * radius) / shell, (p[i + 2] * radius) / shell)
    if (!creekLocal(world, ...base, local)) continue
    const { pond } = world.wetlandAt(...local)
    if (Number.isNaN(pond)) continue
    ponds++
    assert.ok(shell - radius > pond, `road at ${local} is ${pond - (shell - radius)} m below pond`)
  }
  assert.ok(ponds > 0, 'the fixture must include pond crossings')
})

test('a track through a pond has a raised surface and earth fill without a creek crossing', () => {
  const wet = new World({ seed: 11, creeks: { enabled: true }, climate: { moistureBias: 0.35 } })
  const pond = wet.wetlandAt(636, -940).pond
  assert.ok(pond > wet.frame.height(636, -940) + 0.7)
  const link: NetworkLink = {
    key: 'pond',
    type: 'track',
    from: 'a',
    to: 'b',
    points: [
      [588, -940],
      [684, -940]
    ],
    length: 96
  }
  const { position, kind } = corridorRibbons([link], wet.frame, draw, undefined, (x, z) =>
    creekWater(wet, wet.frame, x, z)
  )
  let checked = 0
  for (let v = 0; v < kind.length; v++) {
    if (kind[v] === 2 && position[3 * v] === 636) {
      assert.ok(position[3 * v + 1] > pond, 'both sides of the track must clear the pond')
      checked++
    }
  }
  assert.equal(checked, 2)
  assert.ok(kind.includes(4), 'earth fill supports the track')
})
