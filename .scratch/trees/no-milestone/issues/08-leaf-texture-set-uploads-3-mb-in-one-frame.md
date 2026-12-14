# 08: A species' leaf textures upload 3 MB in one frame when its meshes first draw

**Status:** needs-triage
**Blocked by:** None (can start immediately)

Found in [common 116](../../../common/issues/116-impostors-to-1-5-km.md). `getLeafTextureSet`
(`packages/trees/src/materials.ts`) draws three 512 px RGBA textures per leaf shape and style (albedo, normal,
surface: 1 MB each, with mips about 1.3 MB). The renderer uploads all three in the frame that first draws a mesh of that
species, so a species coming into mesh range costs one frame of about 3 MB, twelve times the forest spec's
≤ 256 KB upload per frame ([common 109](../../../common/issues/109-spec-forests-from-ground-to-orbit.md)).

Measured on the scatter page (`?worldseed=11&sun=28,50`, WebGL2, probe `forest-116-probe.mjs cache`): frames of
6,144 KB and 3,072 KB of texture writes (two species, then one) on the first visit, and 6,272 KB and 3,200 KB on the
reload, with the impostors coming from cache. Impostor bakes no longer cause it: since 116 they sample a 64 px copy
(48 KB). On WebGPU the same uploads land before the page reports ready in that probe, so they don't show there, but a
camera flying into a new species' range pays them.

## Acceptance

- [ ] No frame uploads more than 256 KB of leaf textures when a species' meshes first draw (upload probe, scatter
      page, both backends, first visit and reload)
- [ ] Leaves look the same up close (shot pair at 5 m and 40 m)

## Comments

- **2026-12-13** — Options: upload the 512 px mips over several frames (`texSubImage`/`writeTexture` strips, as the
  impostor cache does), draw the leaves at 256 px until the full set is in, or ship the sets as compressed textures.
