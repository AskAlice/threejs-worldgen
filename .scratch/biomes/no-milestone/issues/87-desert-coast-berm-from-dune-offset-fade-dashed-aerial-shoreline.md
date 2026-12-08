# 87: Desert coasts get a ~0.9 m berm from the dune offset fading out; aerial curvature aliasing draws it as a pale dashed ring

**Priority:** P2
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

Seen on `water/vanilla/water.html` (planet, default coast) from 2–6 km up: a pale/dark dashed rim runs along
the desert waterline. Found while checking common #04 (seabed depth shading). It is not the seabed or the water:

- With the ocean removed, the dashes are pixel-for-pixel the same (ocean vs no-ocean diff is 0 on the rim pixels).
- With the terrain albedo set to a flat grey, or in the `biomes`/`lod` debug views, the rim still shows (darker).
  So it is geometry, not a colour threshold.
- Decoded channels at 6 km: on a dash pixel `ridge` ≈ 0.24 (`ridgeAccent` +4 % albedo). On the gap next to it,
  `cavity` ≈ 0.31 (−5 % albedo `cavityAO`, −6 % `aoNode`). That is ~17 % alternating contrast, which matches the
  measured 16 %.

**Root cause.** `World.sampleAt`'s `dunes` shape adds `w × amount × (crest² × (0.6 + 0.4 fbm) − 0.3)`.

- At 9 m amplitude, the `− 0.3` sinks every dune trough 2.7 m below the unshaped ground.
- Near the sea the coast biome takes over within `coastHeight` (2.2 m). So the desert weight `w` fades to 0 over
  ~20 m of beach, and the offset fades with it: the ground steps back up into a ~0.9 m berm right at the waterline.
- Elevation transect from the demo focus, 4 m spacing: `… −1.01, −0.37, 0.22, 0.80, 0.94, 0.42, 0.55, 0.78 …`
- The berm is narrower than an aerial LOD's vertex spacing. The per-vertex 9-point curvature (`chunk.ts`,
  `tanh((eC − avg) / step × 4.5)`) therefore catches it only on vertices that land on it.
- The dune phase alternates along the shore (crest vs trough), so the ridge/cavity sign alternates too: dashes at
  the dune period.

**Why it was not fixed in #04.** Making dunes purely additive, which drops the offset, passes the test below and
removes the berm. But it shifts desert heights, and the water demo's `locateCoast()` argmax then picks a different
hero site, a dark forest coast instead of the desert beach. Fading only the offset over a broad height band
(`smoothstep(sea, sea + 20 | 40, h)`) also moves the site.

So the fix needs one of:
- a decision to accept a new demo site, or
- the demo pinning its coast site,

and other agents' work (boat, flora, grass) is tuned to the current site.

- [ ] Dune shaping cannot raise the ground where it fades (no berm at desert waterlines)
- [ ] Regression test: on the water demo planet (`earthLike({ seed: 7, radius: 120_000, origin: [12, -125] })`),
  desert-only dune shaping never lowers the ground below the unshaped world. The test (fails on the current code,
  passes with the additive form) is below.
- [ ] The water demo's coast site is either kept (pinned) or re-approved
- [ ] 6 km aerial of the demo coast shows no dashed waterline rim

```ts
test('Dune shaping only adds relief, so where dunes fade at a coast the ground cannot rise into a berm', () => {
  const only = (shaped: boolean) =>
    BIOMES.map((b) => ({ ...structuredClone(b), shape: shaped && b.id === 'desert' ? b.shape : ('none' as const) }))
  const base = earthLike({ seed: 7, radius: 120_000, origin: [12, -125] })
  const dunes = new World({ ...base, biomes: only(true) })
  const flat = new World({ ...base, biomes: only(false) })
  const desert = dunes.options.biomes.findIndex((b) => b.id === 'desert')
  const s = createSample()
  const t = createSample()
  let checked = 0
  const n = 6000
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n
    const r = Math.sqrt(1 - y * y)
    const a = i * Math.PI * (3 - Math.sqrt(5))
    dunes.sampleAt(Math.cos(a) * r * 120_000, y * 120_000, Math.sin(a) * r * 120_000, s)
    let w = 0
    for (let k = 0; k < s.count; k++) if (s.biomes[k] === desert) w = s.weights[k]
    if (w < 0.02) continue
    flat.sampleAt(Math.cos(a) * r * 120_000, y * 120_000, Math.sin(a) * r * 120_000, t)
    checked++
    assert.ok(s.elevation >= t.elevation - 1e-9, `dunes lowered the ground at desert weight ${w.toFixed(2)}`)
  }
  assert.ok(checked > 40)
})
```

## Comments

- **2026-12-08** — Filed from common #04. Evidence:
  - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-bbd67234-3a409e69564eb820/96e9edfb-4367-470a-81c0-dc5be5fc5ad2/scratchpad/shots/p8-water/tdbg-montage2.png`:
    rim with ocean, without ocean, and with flat grey albedo.
  - `/tmp/claude-1000/-home-alice--t3-worktrees-threejs-worldgen-t3-bbd67234-3a409e69564eb820/96e9edfb-4367-470a-81c0-dc5be5fc5ad2/scratchpad/shots/p8-water/tdb-montage.png`:
    `biomes` and `lod` debug views.
  - Focus moves per variant (`?dunefix=` temp switch): none `[100888,47351,-44491]`, additive / broad-40
    `[115604,-8790,-30958]`, broad-20 `[-94583,24842,69548]`.
- **2026-12-08** — Coordinator: held until biomes 20 (dotted line on ridge crests) is fixed. Both look like the per-vertex curvature (`ridgeAccent`/`cavityAO`) aliasing on features narrower than an aerial level's vertex spacing; 20's fix may remove the dashes here, leaving only the dune-offset berm in `World.sampleAt`.
