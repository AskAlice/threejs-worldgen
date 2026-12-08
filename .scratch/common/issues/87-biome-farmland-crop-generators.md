# 87: Crop generators for every biome's farmland mix

**Status:** needs-triage
**Blocked by:** None (can start immediately).

Split from common 36, which resolved with corn and wheat only. The farmland mix per biome comes from the forest map's
settlement-clearings decision (common 73). A 2026-12-08 comment on 36 says the crop generators in
`scripts/blender/rural.py` should cover all of it, but 36 had no acceptance box for this:

- temperate: mixed crops and pasture, apple orchards
- taiga: hay meadows
- Mediterranean: olive groves, vineyard rows, wheat
- steppe and savanna: big grain fields, rangeland
- tropical: plantation rows
- desert: irrigated oasis strips

Same rules as 36: our own models only (no third-party scans, models or downloaded textures), and only changes that
survive a GLB export.

## Acceptance

- [ ] One generator (or a `crop_group` mode) per crop in the list above that corn and wheat don't already cover
- [ ] Each renders with `scripts/blender/render_assets.py --only <asset>`; before/after images linked in Comments
- [ ] A GLB round trip of each shows the same look

## Comments

- **2026-12-08** — Filed by the common 36 livestock pass so the biome list isn't lost when 36 resolves.
