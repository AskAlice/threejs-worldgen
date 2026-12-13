# 137: Far flora impostors read fuller than the meshes they replace

**Status:** in-progress
**Blocked by:** [114 — Far mesh and crossfade (T1)](114-far-mesh-and-crossfade.md)

Seen while verifying [common 132](132-biomes-terrain-shrubs-vanish-after-impostor-bake.md) (WebGPU, headless, main
`ce859cab` + `29f8b56a`). On `biomes/vanilla/terrain.html?clean` and `biomes/react/terrain-r3f.html?clean` (rocky
desert, camera 175 m from focus, 21 m above ground), once `bakeVegetationImpostors` has swapped the impostor levels in,
the same instances draw in the same places as with `&impostors=0`, but they look different:

- The sparse desert shrubs at ~40 m (sagebrush, rabbitbrush, creosote, yucca; impostor from 19.8 m) draw as solid,
  pale, rounded blobs; as meshes they are thin twiggy tufts that barely show against the ground.
- Two junipers / pinyons at ~60–170 m that draw bare (branches only) as meshes draw with full green crowns as impostors.
- Impostors cast no shadow (by design), so the darker ground patch under each tree disappears at the switch.

So the mesh-to-impostor hand-off pops in coverage and colour, and a shot taken before the idle-time bake differs from
one taken after it. Not yet known which part causes it: the page's small atlas (`size: 128`, `frames: 4`, so 32 px
per view, then dilation and mipmaps filling twig gaps), the per-instance crown thinning in `applyImpostorWeather`
(threejs-trees) not matching the leaf material's, or the far mesh (T1, `fc765b01`) dropping leaf cards so the mesh is
the one that is wrong.

## Acceptance

- [ ] Find which level is wrong for the bare junipers (full mesh up close, far mesh, impostor) and fix it
- [ ] Sparse shrubs keep roughly their mesh coverage and brightness as impostors (shot pair at the hand-off distance)
- [ ] `terrain.html?clean` shots before and after the bake match at a glance (vanilla and R3F)

## Comments

- **2026-12-13** — Filed from common 132. Shots: `fix-vanilla2-late.png` (impostors) vs `fix-vanilla-noimp2-late.png`
  and `fix-vanilla2-early.png` (meshes), `fix-r3f-late.png` vs `fix-r3f-noimp-late.png`, under the coordinator's
  `shots/fix-132/run1/` directory. Related: [116](116-impostors-to-1-5-km.md) (lighting matches the meshes at the
  hand-off).
- **2026-12-13** — Triaged: ready-for-agent, blocked by [114](114-far-mesh-and-crossfade.md). One suspect is the T1 far
  mesh, which 114 is still changing, and the hand-off this ticket judges is 114's crossfade. Take it after 114 lands, and
  together with [116](116-impostors-to-1-5-km.md) if that is free, since both edit `packages/scatter/src/impostor.ts` and
  the impostor bake.
- **2026-12-13** — 114 is done (`01708706`), so this is unblocked. 116 still waits on 115, so this goes ahead on
  its own, paired with [trees 07](../../trees/no-milestone/issues/07-far-mesh-casts-no-shadow.md) (same hand-off, same
  shots). Claimed by the forest coordinator; a delegated agent is on it.
