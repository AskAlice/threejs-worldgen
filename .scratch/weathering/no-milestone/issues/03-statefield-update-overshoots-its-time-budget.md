# 03: `StateField.updateFromWeather` runs 3–4× over its time budget

**Status:** needs-triage
**Blocked by:** None (can start immediately).

Found while fixing [worldgen 03](../../../worldgen/no-milestone/issues/03-world-demo-weather-realism-snow-edge-and-rain-under-blue-sky.md).
`updateFromWeather(weather, time, budget)` only checks the budget after a whole row. A row is `resolution` texels ×
`surface.samples` history samples of `Weather.at`. The world page calls it with `budget = 1` ms on a 128² field
(12 samples), so a row is ~1,500 weather samples. Measured on `world.html?view=forest&weather=snow` (headless
WebGPU, 180-frame mean): 3.2–3.9 ms of main-thread time per frame, with the sky's cloud source and with the
weather's own cover alike. On `weather=storm`, `Precipitation.update` adds another 2.4–2.7 ms per frame (storm
evaluation at the camera).

- [ ] `updateFromWeather` stays within ~1.5× its `budget` per call (check the budget inside the row, or split rows)
- [ ] Storm-preset `Precipitation.update` cost found and reduced, or recorded why it is inherent
- [ ] Re-measure both on the world page; a full field pass still completes within a few seconds

## Comments

- **2026-12-08** — Filed from worldgen 03 (timings from wrapping the calls in the page for 180 frames).
