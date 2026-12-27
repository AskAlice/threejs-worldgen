# 158: Scene-hooked packages update again for every shadow map the scene renders

**Status:** in-progress
**Blocked by:** None (can start immediately)

Found by [common 116](116-impostors-to-1-5-km.md). The worldgen packages update themselves from the scene's
`onBeforeRender` (`subscribeScene` in `threejs-heightfield`). A shadow map renders the scene too, so every listener
runs once for the main render and again for each shadow pass, unless it throttles itself.

Measured in `Scatter`: its listener skipped renders within 4 ms of its last update, but an update plus a shadow pass
takes longer than that. While tiles were pending, the gallery spent its 3 ms build budget twice every frame (in
`renderShadow` 232–238 ms/s, in the main render 240–245 ms/s; CPU profiles
`~/.cache/threejs-worldgen-coord/shots/forest-116/r7/prof-gallery-*.cpuprofile`). Fixed for the scatter in 116: its
hook now updates only on renders with its own camera, or on any render once 100 ms pass without one.

Still updating on every render, shadow passes included. Time per second of wall clock under each scene listener on
the gallery overview (same profile, WebGPU, while far tiles streamed):

| listener | main render | shadow pass |
|---|---|---|
| `scatter` (before the 116 fix) | 240.6 ms | 227.5 ms |
| `biomes` terrain (`terrain.ts`, chunk selection; 4 ms throttle like the scatter's) | 42.5 ms | 36.7 ms |
| `biomes` rivers (`rivers.ts`) | 7.6 ms | 5.3 ms |
| `grass` (`grass.ts`; 4 ms throttle) | 5.3 ms | 5.2 ms |
| `city` network tiles | 3.7 ms | 2.5 ms |
| `city` farmland tiles | 1.3 ms | 1.4 ms |
| `water` ocean (`ocean.ts`) | 1.3 ms | 0.6 ms |

Not on this page, same hook: `city` `Settlements` and `City`, `grass` `Corn`, `props` `Props`. The terrain's chunk
selection is a per-camera choice the shadow camera should not drive either.

## Acceptance

- [x] Each listener above updates once per frame (or says in a comment why it must run per pass), with a unit test like
      the scatter's (`a scene render updates the scatter once a frame`); a shared guard in `subscribeScene` may serve
      them all
- [ ] A CPU profile of the gallery overview shows none of them under `renderShadow`

## Comments

- **2026-12-14** — Renumbered 154 → 157 → 158: main filed its own 154 (gallery renderer hangs) and 157 (gate and
  network changes) while this sat on the common 116 branch.
- **2026-12-26** — The shared scene hook checks the shadow pass override material before dispatching
  world updates. The original scene callback still runs for every pass, including each light. Other
  override materials still dispatch normally. The new test failed before the guard and passed after
  it, along with 34 other scene, scatter and placement tests. The gallery profile is still pending.
