# 03: White dithered patches on the sky demo's coastal terrain

**What to build:** Find and remove the white, stippled patches that appear on the grass in the sky demo's 1 km view.

**Blocked by:** None (can start immediately).

**Status:** needs-triage

- [ ] Sky demo (`example/sky/vanilla/sky.html`), dolly out to about 1 km: no white speckled patches on the terrain, with clouds on or off
- [ ] Before/after capture of the same view

## Notes

* Seen while capturing common #02. The view is 1 km out along the start view (camera about 200 m up), headless Chrome, WebGPU.
* The patches are white and dithered. Some are leaf-shaped, up to about a tenth of the frame. Their shape and position change between frames and loads.
* They are not cloud-driven. They show with `systemSize` 0 and 45 km in the same session, and the demo spawns nothing from cloud cover.
* Suspects (unverified): foliage or impostors still streaming, or the ocean or its foam showing through low terrain LODs near the coast (`skySeaAt` / `globeDrop`).

## Comments
