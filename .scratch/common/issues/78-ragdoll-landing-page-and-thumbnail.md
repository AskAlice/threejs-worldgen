# 78: Ragdoll landing page and demo thumbnail

**Status:** needs-triage

**Blocked by:** None (can start immediately).

`threejs-ragdoll` (common 16) has two demo pages, an entry in `example/demos.html` and a row in the README docs map,
but no landing page under `landing/packages/` and no thumbnail. Its demos card shows no picture, and
`landing/readme-cards.mjs` fills a package README's demo-cards block only for packages with a landing page, so
`packages/ragdoll/README.md` has hand-written links instead (like threejs-particles).

- [ ] `landing/packages/ragdoll.mjs` lander (pitch, demos, hero) and `ragdoll` in `ORDER` (landing/seo.mjs)
- [ ] `landing/media/ragdoll/thumb.jpg` and hero, from the demo at rest and mid-fall; the demos card uses the thumb
- [ ] `npm run readme:cards` writes the demo-cards block into `packages/ragdoll/README.md`; `npm run build:site` passes

## Comments
