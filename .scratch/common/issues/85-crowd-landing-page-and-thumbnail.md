# 85: Crowd landing page and demo thumbnail

**Status:** needs-triage

**Blocked by:** None (can start immediately).

`threejs-crowd` (common 18) has two demo pages, an entry in `example/demos.html`, `landing/seo.mjs` demo entries and
a row in the README docs map, but no landing page under `landing/packages/` and no thumbnail. This is the same gap
as `threejs-character` (common 82) and `threejs-ragdoll` (common 78). `packages/crowd/README.md` has hand-written
links.

- [ ] `landing/packages/crowd.mjs` lander (pitch, demos, hero) and `crowd` in `ORDER` (landing/seo.mjs)
- [ ] `landing/media/crowd/thumb.jpg` and hero, from the demo running with a ball mid-crowd; the demos card uses it
- [ ] `npm run readme:cards` writes the demo-cards block into `packages/crowd/README.md`; `npm run build:site`
      passes

## Comments
