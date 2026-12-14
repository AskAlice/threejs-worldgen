# 30: Alpha-to-coverage blades write their coverage into the canvas alpha

**Status:** ready-for-agent
**Blocked by:** None (can start immediately)

Found in [common 116](../../../common/issues/116-impostors-to-1-5-km.md). three draws alpha-to-coverage materials
unblended (`alphaToCoverage` makes `isOpaque()` false, so the output alpha is kept), so the coverage lands in the
canvas's alpha channel and the browser composites the page behind the canvas through it. On WebGL2 the page shows
through the anti-aliased edges as light halos (a magenta page background turns them magenta); on WebGPU they read as
dark dotted outlines. Tree impostors and leaves had it and now use `enableAlphaToCoverage` from threejs-scatter:
alpha-to-coverage with `CustomBlending`, colour `One`/`Zero` and alpha `Zero`/`One`, which keeps the target's alpha.

The grass material (`packages/grass/src/material.ts`, `alphaToCoverage: true` in `createGrassMaterial`) has the same
setup. It also has an `alphaTest`, which three's A2C ramp starts from, so its edges are narrower, but the blade tips
and billboard fringes still write partial alpha.

## Acceptance

- [ ] The grass material keeps the target's alpha (the same blending as `enableAlphaToCoverage`, or that helper if
      grass may depend on threejs-scatter)
- [ ] A meadow shot on the grass page with `document.body.style.background = 'magenta'` shows no magenta at blade
      edges on WebGL2, and no dark dotted fringes on WebGPU; the shot is otherwise unchanged
