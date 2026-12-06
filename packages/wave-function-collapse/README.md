# threejs-wave-function-collapse

Tile-based 3D Wave Function Collapse (WFC) solver and instanced three.js renderer, structured around shared
procedural synthesis abstractions designed to also host grid-free graph-grammar generators.

- **Zero-three.js core (`threejs-wave-function-collapse/core`):** deterministic seeded PRNG, socket matching, rotation
  expansion, bitset AC-3 propagation, lazy min-heap entropy collapse, undo-trail backtracking + bounded restarts, and
  declarative constraints (fixed cells, boundary sockets, tag/level rules, 2D footprint / height-field masks).
- **three.js layer (`threejs-wave-function-collapse`):** `GLTFLoader`-backed `AssetLibrary`, one `InstancedMesh` per
  `(tile, material)` via `InstancedSynthesisView`, imperative `WFCModel` class with `.object`, `set`/`reset`,
  `update()`, `dispose()`, and `static create()`.
- **React Three Fiber (`threejs-wave-function-collapse/react`):** StrictMode-safe `<WFCBuilding />` and
  generator-agnostic `<SynthesisView />`. `react` and `@react-three/fiber` are optional peer dependencies.

```bash
npm i threejs-wave-function-collapse three
```

## Quick start (three.js)

```ts
import {
  WFCModel,
  createSyntheticBuildingAssetLibrary,
  createSyntheticBuildingTileset
} from 'threejs-wave-function-collapse'

// 1. From a real tileset.json + GLB files:
const model = await WFCModel.create('/assets/wfc/tileset.json', {
  seed: 42,
  size: [10, 5, 10]
})
scene.add(model.object)

// 2. Or synchronously with the built-in synthetic building tileset:
const manifest = createSyntheticBuildingTileset()
const library = createSyntheticBuildingAssetLibrary(manifest)
const synth = new WFCModel(manifest, library, { seed: 7, size: [10, 5, 10] })
scene.add(synth.object)

// Live updates and cleanup:
synth.set({ seed: 8 })
synth.dispose()
library.dispose()
```

## Pure core (Node / Web Workers, no three.js)

```ts
import {
  WaveFunctionCollapseSolver,
  createSyntheticBuildingTileset,
  validateTileset
} from 'threejs-wave-function-collapse/core'

const manifest = createSyntheticBuildingTileset()
const check = validateTileset(manifest)
if (!check.valid) throw new Error(check.errors.map((e) => e.message).join('\n'))

const solver = new WaveFunctionCollapseSolver(manifest, {
  seed: 7,
  size: [12, 6, 12],
  footprint: (x, z) => x >= 1 && x <= 10 && z >= 1 && z <= 10
})
const result = solver.solve()
// result.status === 'solved'
// result.payload.cells -> plain array of { tileId, rotation }
// result.placements    -> world-space SynthesisPlacement[]
```

## React Three Fiber

```tsx
import { WFCBuilding } from 'threejs-wave-function-collapse/react'

<WFCBuilding manifestUrl="/assets/wfc/tileset.json" seed={7} size={[10, 5, 10]} />
```

## Binding tileset contract

This package implements the shared tileset contract verbatim:

- **Axes & units:** three.js / glTF convention, metres, `+Y` up.
- **Cell:** `cellSize = [3.0, 3.2, 3.0]` (arbitrary positive `[sx, sy, sz]` supported; horizontal `sx === sz` required
  for rotated tiles). Tile mesh origin sits at horizontal cell center with `y = 0` at cell bottom:
  `x ∈ [-sx/2, sx/2]`, `y ∈ [0, sy]`, `z ∈ [-sz/2, sz/2]`.
- **Faces:** `px` (`+X`), `nx` (`-X`), `pz` (`+Z`), `nz` (`-Z`), `py` (`+Y`, top), `ny` (`-Y`, bottom).
- **Rotation:** `r ∈ {0, 1, 2, 3}` quarter-turns CCW about `+Y` seen from above (`rotation.y = r * π / 2`).
  One quarter-turn maps horizontal faces `px → nz → nx → pz → px`. A rotated tile's socket on face `f` is the source
  tile's socket on the face that rotates into `f`.
- **Horizontal socket matching (`px`, `nx`, `pz`, `nz`):**
  - `"-1"` means empty (air) and matches only `"-1"`.
  - A socket ending in `"s"` is symmetric and matches only itself (`"wall0s"` ↔ `"wall0s"`).
  - Otherwise an asymmetric socket `"N"` matches its mirror `"Nf"` (`"wall1"` ↔ `"wall1f"`).
- **Vertical socket matching (`py`, `ny`):**
  - `"-1"` means empty and matches only `"-1"`.
  - `"v<name>_i"` (rotation-invariant) or `"v<name>_<0..3>"` (oriented).
  - Top matches bottom when names match and either both are invariant or rotation indices are equal.
  - Rotating a tile by `k` adds `k (mod 4)` to the rotation index of non-invariant vertical sockets.
- **Manifest (`tileset.json`):**
  - `rotations` lists allowed quarter-turns (`[0]` means fixed).
  - Reserved tags: `"air"` (empty tile: `mesh: null`, all sockets `"-1"`), `"ground"` (restricted to `y = 0` by
    default), `"roof"`.
  - `levels` (optional) restricts inclusive `{ min?, max? }` y-levels.

## Extension points for grid-free graph grammars (ticket 44)

The package separates generic synthesis abstractions from the tile-grid WFC implementation so Merrell's example-based
graph-grammar generator can live alongside `WaveFunctionCollapseSolver` without duplicating RNG, asset loading,
constraints, or instancing:

| Shared layer | Export | How tile WFC (42) uses it | How graph grammars (44) extend it |
|---|---|---|---|
| Seeded RNG & weights | `SeededRng`, `hashSeed`, `pickWeightedIndex` | Weighted min-entropy collapse and deterministic tie-breaking | Weighted production rule derivation and continuous null-space sampling |
| Asset abstraction | `PrimitiveAsset`, `AssetCatalog`, `tilesetToCatalog` | `TileDefinition extends PrimitiveAsset` (`kind: 'tile'`) | Register edge/face/corner/prop decorative meshes (`kind: 'edge-detail' \| 'face-detail' \| 'corner-detail' \| 'prop'`) alongside tileset GLBs |
| Generator base | `BaseSynthesisGenerator<TOptions, TPayload>`, `SynthesisGenerator`, `SynthesisResult<TPayload>` | `WaveFunctionCollapseSolver extends BaseSynthesisGenerator<WFCSolverOptions, WFCGridResult>` | Implement `GraphGrammarGenerator extends BaseSynthesisGenerator<GraphGrammarOptions, DerivedGraphResult>` |
| Pluggable constraints | `SynthesisConstraint<TContext>` | `WFCConstraintContext` (domain masks, cell pins, tag masks) | Define `GraphGrammarConstraintContext` (closed-loop angle checks, non-intersection rejection, boundary locking, morph bounds) |
| Placement output | `SynthesisPlacement` (`assetId`, `position`, `rotation`, `scale?`, `tags?`, `meta?`) | `gridResultToPlacements()` emits cell centers + quarter-turn Y rotations | `graphResultToPlacements()` emits continuous positions, edge-aligned Euler rotations, and optional edge-length `scale` |
| Instanced rendering | `AssetLibrary`, `loadAssetLibrary`, `InstancedSynthesisView`, `<SynthesisView />` | `WFCModel` delegates all three.js instancing to `InstancedSynthesisView` | Feed `result.placements` directly into `InstancedSynthesisView` or `<SynthesisView />` (zero new instancing code needed) |

## License

Apache-2.0
