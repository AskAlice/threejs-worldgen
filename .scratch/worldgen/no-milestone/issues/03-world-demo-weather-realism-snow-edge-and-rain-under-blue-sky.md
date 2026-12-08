# 03: World demo weather realism: snow stops at a hard line, rain falls under a blue sky

**What to build:** Make the combined world demo's weather read as one weather everywhere in frame. Today the snow
preset whitens only a 1 km square around the camera focus, so distant hills stay green behind a hard line, and the
rain and storm presets drop rain on sunlit ground under a clear blue sky for at least the first ~15 s.

**Blocked by:** None (can start immediately).

**Status:** needs-triage

**Type:** bug

- [ ] `world.html?clean&weather=snow&view=forest`: no visible snow/no-snow boundary on terrain in frame (the field
      fades out with distance, or a far-field snow term covers terrain outside the `StateField`)
- [ ] `world.html?clean&weather=rain` and `weather=storm`: once rain is falling at the camera, the sky over the camera
      is overcast (clouds cover it, direct sun and hard shadows dimmed)
- [ ] The HUD fps line agrees with the frame meter (or the discrepancy is explained)

## Evidence

Captured 2026-12-08 with the headless WebGPU harness at seed 7, 12–15 s settle (screenshots not committed):

- **Snow edge.** `weather=snow&view=forest`: trees and the near slope are white, the hilltop behind them is green, with a
  hard horizontal boundary between them. Cause: the demo's `StateField` is
  `new StateField({ center: [controls.target.x, controls.target.z], size: 1024, resolution: 128 })`
  (example/worldgen/vanilla/world.ts:677), so terrain more than ~512 m from the focus never receives snow. The coastal
  view hides it (sea beyond), which is why the lander uses that framing.
- **Rain under a blue sky.** `weather=rain` and `weather=storm` (coastal view): rain streaks over sunlit grass with
  crisp tree shadows under a mostly clear blue sky with a few cumulus. The presets set `fronts.coverage` 0.85–0.9
  (world.ts WEATHER_CONFIGS), but the cloud cover at the camera stays low while precipitation is already on.
- **HUD fps.** In the same runs the page's frame meter read 14–26 fps while the HUD line read `0.5`–`1.3 fps`
  (world.ts:1514-1518 computes it per loop call). Cause not investigated; may be harness-specific.

## Comments

- **2026-12-08** — Filed while capturing landing media for worldgen #29; the lander avoids these frames (snow is shown
  at the coastal view, no rain/storm stills).
