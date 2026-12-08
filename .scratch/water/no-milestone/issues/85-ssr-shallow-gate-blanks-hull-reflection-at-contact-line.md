# 85: Shallow-water gate blanks the screen-space reflection along a hull's contact line

**What to build:** The water's screen-space reflection of an object standing in deep water (the moored boat's hull,
a pier post) must reach the waterline, not stop a few pixels short behind a pale sky-coloured strip.

**Context:** Found while fixing #84. The SSR weight includes `smoothstep(0.12, 0.5, depth)`, where `depth` is the
water depth to whatever the full-resolution scene depth shows behind the surface. Next to a hull that is the
submerged hull wall itself, so `depth` reads a few centimetres and the reflection fades to sky in a band along the
contact line (`water/vanilla/water.html?surface=plane`, 2.6 m above the river, 16 m from the boat; also on the planet
coast). Removing the gate fills the band but brings back speckled false hits at the contact, which is what the gate
protects shallow sandbars from. A fix must tell a shallow bed from a submerged wall (e.g. by the bed's slope or the
hit's distance) without adding a sampled texture (16 per fragment stage on WebGPU).

**Blocked by:** None (can start immediately).

**Status:** needs-triage

- [ ] At 2.6 m beside the boat, the hull's reflection reaches its waterline with no pale strip
- [ ] Shallow sandbars and riverbanks show no dark contour lines (default flat and coast views unchanged)
- [ ] No new sampled texture in the water material
- [ ] Water tests and typecheck pass

## Comments
