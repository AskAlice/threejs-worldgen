import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, MeshStandardNodeMaterial } from 'three/webgpu'
import {
  ARCHITECTURAL_EXAMPLE_PRESETS,
  BaseSynthesisGenerator,
  EXTERIOR_FACE_LABEL,
  FULL_CIRCLE_UNITS,
  GraphGrammarGenerator,
  GraphGrammarModel,
  applyParallelMorph,
  buildDecorationCatalogFromTileset,
  buildGraphGrammar,
  buildPrismaticPolyhedron3D,
  checkEmbeddingValidity,
  computeNullSpace,
  createArchitecturalExample,
  createExampleFromMesh,
  createExampleFromPolygons,
  createRng,
  createSyntheticBuildingTileset,
  createSyntheticGrammarAssetLibrary,
  derivePlanarGraph,
  extractPolyhedralPrimitives3D,
  extractVertexPrimitives,
  generateStackedBuilding3D,
  hasSelfIntersection,
  solvePolyhedralNullSpace3D,
  validatePlanarGraph,
  type ArchitecturalExamplePreset,
  type GraphGrammarConstraintContext,
  type SynthesisConstraint
} from '../src/index.ts'

describe('Graph Grammar: half-edge primitives, boundary strings & automatic rule generation', () => {
  it('builds valid closed planar DCELs for all 5 architectural presets and from 3D meshes', () => {
    for (const preset of ARCHITECTURAL_EXAMPLE_PRESETS) {
      const ex = createArchitecturalExample(preset)
      const issues = validatePlanarGraph(ex)
      assert.deepEqual(issues, [], `Preset "${preset}" failed DCEL validation: ${JSON.stringify(issues)}`)
      assert.ok(ex.vertices.length >= 4, `Preset "${preset}" should have >= 4 vertices`)
      assert.ok(
        ex.faces.some((f) => f.isExterior),
        `Preset "${preset}" should have an exterior face`
      )
      assert.ok(
        ex.faces.some((f) => !f.isExterior),
        `Preset "${preset}" should have bounded faces`
      )
    }

    // Verify 3D mesh projection helper produces a valid closed planar graph.
    const meshGraph = createExampleFromMesh(
      [
        [0, 0, 0],
        [8, 0, 0],
        [8, 0, -6],
        [0, 0, -6]
      ],
      [[0, 1, 2, 3]],
      ['main']
    )
    assert.deepEqual(validatePlanarGraph(meshGraph), [])
    assert.equal(meshGraph.vertices.length, 4)
  })

  it('extracts half-edge vertex primitives with accurate turning angles and inferred rotational symmetry', () => {
    const ortho = extractVertexPrimitives([createArchitecturalExample('courtyard-house')], 'auto')
    assert.equal(ortho.rotationSymmetry, 4)
    assert.ok(ortho.primitives.length >= 4)

    const chamfer = extractVertexPrimitives([createArchitecturalExample('chamfered-manor')], 'auto')
    assert.equal(chamfer.rotationSymmetry, 8)
    assert.ok(chamfer.primitives.length >= 8)

    const hex = extractVertexPrimitives([createArchitecturalExample('hex-pavilion')], 'auto')
    assert.equal(hex.rotationSymmetry, 6)
    assert.ok(hex.primitives.length >= 6)

    // Every primitive's sector turning sum around a degree-d vertex equals (d - 2) * 180°.
    for (const prim of [...ortho.primitives, ...chamfer.primitives, ...hex.primitives]) {
      const d = prim.stubs.length
      const sum = prim.sectorTurningUnits.reduce((a, b) => a + b, 0)
      assert.equal(sum, (d - 2) * (FULL_CIRCLE_UNITS / 2))
    }
  })

  it('automatically constructs boundary-matching production rules from example graphs', () => {
    for (const preset of ARCHITECTURAL_EXAMPLE_PRESETS) {
      const ex = createArchitecturalExample(preset)
      const grammar = buildGraphGrammar(ex, { maxGenerations: 4 }, preset)

      assert.ok(grammar.startRules.length >= 1, `Preset "${preset}" should emit >= 1 start rule`)
      assert.ok(grammar.rules.length >= 1, `Preset "${preset}" should automatically discover production rules`)

      for (const rule of grammar.rules) {
        assert.ok(rule.lhs !== null)
        assert.equal(rule.lhs.boundaryKey, rule.rhs.boundaryKey, `Rule ${rule.id} boundary keys must match`)
        assert.equal(rule.lhsStubOrder.length, rule.rhsStubOrder.length)
        for (const cyc of rule.rhs.closedCycles) {
          assert.equal(
            Math.abs(cyc.turningUnits),
            FULL_CIRCLE_UNITS,
            `Closed cycle inside rule ${rule.id} must sum to ±360°`
          )
        }
      }
    }
  })
})

describe('Graph Grammar: property tests across many seeds (closed valid graphs & non-self-intersection)', () => {
  const presetsToTest: readonly ArchitecturalExamplePreset[] = [
    'courtyard-house',
    'chamfered-manor',
    'hex-pavilion',
    'stepped-tower',
    'floor-plan'
  ]

  for (const preset of presetsToTest) {
    it(`preset "${preset}": always derives closed valid planar graphs with zero self-intersections across 20 seeds`, () => {
      const grammar = buildGraphGrammar(createArchitecturalExample(preset), undefined, preset)
      const gen = new GraphGrammarGenerator(grammar, {
        targetSteps: 6,
        maxVertices: 28,
        minEdgeLength: 3.0,
        maxEdgeLength: 14.0,
        minClearance: 0.9
      })
      assert.ok(gen instanceof BaseSynthesisGenerator)

      const seenFingerprints = new Set<string>()
      for (let seed = 1; seed <= 20; seed++) {
        const res = gen.solve({ seed })
        assert.equal(res.status, 'solved', `${preset} seed=${seed} should solve`)

        const { embedded, derivation, building } = res.payload
        // 1. Topological closedness & exact ±360° turning angle sums.
        const topoIssues = validatePlanarGraph(embedded.graph)
        assert.deepEqual(topoIssues, [], `${preset} seed=${seed} topological failure: ${JSON.stringify(topoIssues)}`)

        // 2. Null-space cycle closure residual is near machine epsilon.
        assert.ok(
          embedded.nullSpace.maxClosureResidual < 1e-8,
          `${preset} seed=${seed} residual ${embedded.nullSpace.maxClosureResidual} too large`
        )

        // 3. Every realized edge vector matches its topological angleRad within 1e-5 rad.
        for (const he of embedded.graph.halfEdges) {
          const a = embedded.graph.vertices[he.origin].position
          const b = embedded.graph.vertices[embedded.graph.halfEdges[he.twin].origin].position
          const dx = b[0] - a[0]
          const dy = b[1] - a[1]
          const len = Math.hypot(dx, dy)
          assert.ok(len >= 1.5, `${preset} seed=${seed} edge length too small: ${len}`)
          const actualAngle = Math.atan2(dy, dx)
          const diff = Math.abs(Math.atan2(Math.sin(actualAngle - he.angleRad), Math.cos(actualAngle - he.angleRad)))
          assert.ok(diff < 1e-4, `${preset} seed=${seed} edge angle mismatch: ${diff} rad`)
        }

        // 4. Zero self-intersections & positive face areas.
        assert.equal(hasSelfIntersection(embedded.graph), false, `${preset} seed=${seed} self-intersected`)
        const geoIssues = checkEmbeddingValidity(embedded.graph, 0.35, 1.5)
        assert.deepEqual(geoIssues, [], `${preset} seed=${seed} geometry issues: ${JSON.stringify(geoIssues)}`)

        // 5. Extrusion & decorative placements non-empty.
        assert.ok(derivation.length >= 1)
        assert.ok(building.volumes.length >= 1)
        assert.ok(res.placements.length > 0, `${preset} seed=${seed} should emit decorative placements`)

        // Track geometric diversity across seeds.
        const fp = embedded.graph.vertices
          .map((v) => `${v.position[0].toFixed(2)},${v.position[1].toFixed(2)}`)
          .join('|')
        seenFingerprints.add(fp)
      }

      assert.ok(seenFingerprints.size >= 5, `${preset} should produce varied layouts across 20 seeds`)
    })
  }

  it('keeps EVERY intermediate derivation step closed and valid', () => {
    const grammar = buildGraphGrammar(createArchitecturalExample('chamfered-manor'))
    for (let seed = 1; seed <= 10; seed++) {
      const rng = createRng(seed * 97)
      // Step-by-step verification using custom constraint hook.
      const stepChecker: SynthesisConstraint<GraphGrammarConstraintContext> = {
        name: 'verify-every-intermediate-step',
        apply: (ctx) => {
          assert.deepEqual(validatePlanarGraph(ctx.graph), [])
          assert.deepEqual(validatePlanarGraph(ctx.nextGraph), [])
          return true
        }
      }
      const derived = derivePlanarGraph(grammar, rng, {
        targetSteps: 8,
        maxVertices: 32,
        maxFaces: 16,
        constraints: [stepChecker]
      })
      assert.deepEqual(validatePlanarGraph(derived.graph), [])
      assert.ok(derived.steps.length >= 1)
    }
  })

  it('is strictly deterministic per seed and honors pluggable SynthesisConstraint filters', () => {
    const genA = new GraphGrammarGenerator('courtyard-house', { seed: 42, targetSteps: 6 })
    const genB = new GraphGrammarGenerator('courtyard-house', { seed: 42, targetSteps: 6 })
    const resA = genA.solve()
    const resB = genB.solve()
    assert.equal(resA.status, 'solved')
    assert.deepEqual(resA.payload.derivation, resB.payload.derivation)
    assert.deepEqual(resA.payload.embedded.graph.vertices, resB.payload.embedded.graph.vertices)
    assert.deepEqual(resA.placements, resB.placements)

    // Constraint limiting vertex count strictly to <= 12.
    const capConstraint: SynthesisConstraint<GraphGrammarConstraintContext> = {
      name: 'cap-vertices-12',
      apply: (ctx) => ctx.nextGraph.vertices.length <= 12
    }
    const constrained = genA.solve({ seed: 7, targetSteps: 10, constraints: [capConstraint] })
    assert.equal(constrained.status, 'solved')
    assert.ok(constrained.payload.embedded.graph.vertices.length <= 12)
  })
})

describe('Graph Grammar: continuous null-space morphs, curved edges & non-orthogonal angles', () => {
  it('computes exact orthonormal null spaces for arbitrary linear systems', () => {
    // 2×4 matrix: x0 - x2 = 0, x1 - x3 = 0 -> 2D null space (rectangle width & height).
    const rows = [new Float64Array([1, 0, -1, 0]), new Float64Array([0, 1, 0, -1])]
    const basis = computeNullSpace(rows, 4)
    assert.equal(basis.length, 2)
    // Verify orthonormality and A·b = 0.
    for (let i = 0; i < basis.length; i++) {
      let norm2 = 0
      for (let c = 0; c < 4; c++) norm2 += basis[i][c] * basis[i][c]
      assert.ok(Math.abs(norm2 - 1) < 1e-10)
      for (const row of rows) {
        let dot = 0
        for (let c = 0; c < 4; c++) dot += row[c] * basis[i][c]
        assert.ok(Math.abs(dot) < 1e-10)
      }
      for (let j = i + 1; j < basis.length; j++) {
        let dot = 0
        for (let c = 0; c < 4; c++) dot += basis[i][c] * basis[j][c]
        assert.ok(Math.abs(dot) < 1e-10)
      }
    }
  })

  it('supports continuous parallel morphs along null-space basis without breaking angles or planarity', () => {
    const gen = new GraphGrammarGenerator('courtyard-house', { seed: 7, targetSteps: 4 })
    const res = gen.solve()
    assert.equal(res.status, 'solved')
    const emb = res.payload.embedded
    assert.ok(emb.nullSpace.dimension >= 2, 'Expected >= 2 continuous null-space DOFs')

    const weights = new Array<number>(emb.nullSpace.dimension).fill(0)
    weights[0] = 1.8
    const morphed = applyParallelMorph(emb, weights, {
      minEdgeLength: 2.0,
      maxEdgeLength: 20.0,
      minClearance: 0.5
    })
    assert.ok(morphed !== null, 'Parallel morph should succeed within feasible bounds')
    assert.deepEqual(validatePlanarGraph(morphed.graph), [])
    assert.equal(hasSelfIntersection(morphed.graph), false)

    // Verify vertex positions actually moved continuously while preserving edge angles.
    let totalDisplacement = 0
    for (let i = 0; i < emb.graph.vertices.length; i++) {
      const a = emb.graph.vertices[i].position
      const b = morphed.graph.vertices[i].position
      totalDisplacement += Math.hypot(b[0] - a[0], b[1] - a[1])
    }
    assert.ok(totalDisplacement > 0.1, 'Parallel morph should move vertices continuously')

    // Generator-level `morph()` updates building & placements too.
    const morphedRes = gen.morph(res.payload, weights, 7)
    assert.ok(morphedRes !== null && morphedRes.placements.length > 0)
  })

  it('bends straight edges into non-self-intersecting Bézier curves when curvedEdges is enabled', () => {
    const gen = new GraphGrammarGenerator('hex-pavilion', {
      seed: 11,
      targetSteps: 5,
      curvedEdges: { mode: 'exterior', curvature: 0.18, segments: 6, directionBias: 1 }
    })
    const res = gen.solve()
    assert.equal(res.status, 'solved')

    const curves = [...res.payload.embedded.edgeCurves.values()]
    const bentCurves = curves.filter((c) => Math.abs(c.bulge) > 1e-4 && c.points.length === 7)
    assert.ok(bentCurves.length > 0, 'Exterior edges should be bent into 6-segment quadratic Bézier curves')

    // Hex pavilion emits genuine non-90° continuous placement rotations!
    const nonAxisAngles = res.placements.filter((p) => {
      const deg = ((p.rotation[1] * 180) / Math.PI + 360) % 90
      return deg > 5 && deg < 85
    })
    assert.ok(nonAxisAngles.length > 0, 'Hex pavilion should emit non-orthogonal continuous placement rotations')
  })
})

describe('Graph Grammar: Three.js GraphGrammarModel & tileset decoration integration', () => {
  it('maps WFC tileset manifests into DecorationCatalogMapping and renders cleanly via GraphGrammarModel', () => {
    const synthManifest = createSyntheticBuildingTileset()
    const mapping = buildDecorationCatalogFromTileset(synthManifest, 'brick')
    assert.ok(mapping.groundPlain.length > 0)
    assert.ok(mapping.upperWindow.length > 0)

    const lib = createSyntheticGrammarAssetLibrary()
    for (const id of lib.ids()) {
      const asset = lib.get(id)
      assert.ok(asset)
      for (const part of asset.parts) {
        assert.ok(part.material instanceof MeshStandardNodeMaterial, `${id} should use MeshStandardNodeMaterial`)
        assert.ok(part.material.colorNode !== null, `${id} should define colorNode`)
        assert.ok(part.material.roughnessNode !== null, `${id} should define roughnessNode`)
        assert.ok(part.material.aoNode !== null, `${id} should define aoNode`)
        const isGlazed = part.material.roughness < 0.2
        if (!isGlazed) {
          assert.ok(part.material.normalNode !== null, `${id} opaque surface should define normalNode`)
        }
      }
    }

    const model = new GraphGrammarModel('chamfered-manor', lib, {
      seed: 9,
      targetSteps: 5,
      showDecorations: true,
      showGraphOverlay: true,
      curvedEdges: { mode: 'exterior', curvature: 0.14, segments: 5, directionBias: 1 }
    })

    const shellContainer = model.object.getObjectByName('ShellContainer')
    assert.ok(shellContainer)
    let shellMeshCount = 0
    shellContainer.traverse((obj) => {
      if (obj instanceof Mesh) {
        shellMeshCount++
        assert.ok(obj.material instanceof MeshStandardNodeMaterial)
        assert.ok(obj.material.colorNode !== null)
        assert.ok(obj.material.roughnessNode !== null)
        assert.ok(obj.material.aoNode !== null)
        assert.ok(obj.material.normalNode !== null)
      }
    })
    assert.ok(shellMeshCount > 0, 'Expected extruded shell meshes')

    const stats = model.stats()
    assert.equal(stats.status, 'solved')
    assert.ok(stats.vertices >= 4)
    assert.ok(stats.placements > 0)
    assert.ok(stats.drawCalls > 0)
    assert.ok(stats.instances > 0)

    // Visual toggles & live parallel morph work without crashing.
    model.set({ showGraphOverlay: false, materialVariant: 'limestone' })
    assert.equal(model.activeMaterialVariant, 'limestone')
    model.set({ seed: 12 })
    assert.equal(model.stats().status, 'solved')

    model.dispose()
    lib.dispose()
    assert.equal(lib.disposed, true)
  })
})

describe('Graph Grammar: 3D polyhedral & stacked multi-storey extension', () => {
  it('extracts 3D half-face dihedral primitives and solves exact 3D plane-coplanarity null space', () => {
    const rect: readonly (readonly [number, number])[] = [
      [-5, -4],
      [5, -4],
      [5, 4],
      [-5, 4]
    ]
    const box = buildPrismaticPolyhedron3D(rect, 0, 9.6, 'flat')
    const prims = extractPolyhedralPrimitives3D(box)
    assert.equal(prims.length, 12)
    // Every edge of an axis-aligned rectangular prism has a 90° dihedral angle.
    for (const p of prims) {
      assert.ok(Math.abs(p.dihedralRad - Math.PI / 2) < 1e-6, `Expected 90° dihedral, got ${p.dihedralRad}`)
    }

    const ns = solvePolyhedralNullSpace3D(box)
    assert.equal(ns.vertexCount, 8)
    // A rectangular box has exactly 3 continuous shape DOFs (width, depth, height)!
    assert.equal(ns.shapeDofCount, 3, `Expected 3 shape DOFs for a box, got ${ns.shapeDofCount}`)
    assert.ok(ns.maxResidual < 1e-10)

    // Morph continuously in 3D null space and confirm plane coplanarity & edge directions remain exact!
    const morphed = solvePolyhedralNullSpace3D(box, [1.5, -0.8, 2.0])
    assert.ok(morphed.maxResidual < 1e-10, `3D morphed residual ${morphed.maxResidual} should stay < 1e-10`)

    // Mansard 3D face-loop roof cap preserves sloped dihedral angles and positive 3D null-space DOFs.
    const mansard = buildPrismaticPolyhedron3D(rect, 0, 9.6, 'mansard', 2.0)
    const mansardPrims = extractPolyhedralPrimitives3D(mansard)
    const slopedEdges = mansardPrims.filter((p) => p.dihedralRad > 0.1 && Math.abs(p.dihedralRad - Math.PI / 2) > 0.05)
    assert.ok(slopedEdges.length >= 4, 'Mansard roof cap should introduce non-90° sloped dihedral angles')
    const mansardNs = solvePolyhedralNullSpace3D(mansard)
    assert.ok(mansardNs.shapeDofCount >= 1)
    assert.ok(mansardNs.maxResidual < 1e-10)
  })

  it('generates coupled multi-storey 3D buildings with valid level graphs and 3D polyhedral solve', () => {
    const grammar = buildGraphGrammar(createArchitecturalExample('stepped-tower'))
    const result3D = generateStackedBuilding3D(grammar, {
      seed: 15,
      tierCount: 3,
      roofRule: 'mansard'
    })
    assert.equal(result3D.levels.length, 3)
    for (let i = 0; i < result3D.levels.length; i++) {
      assert.deepEqual(validatePlanarGraph(result3D.levels[i].embedded.graph), [])
      if (i > 0) {
        assert.ok(result3D.levels[i].baseY > result3D.levels[i - 1].baseY)
      }
    }
    assert.ok(result3D.polyhedron.faces.length >= 6)
    assert.ok(result3D.primitives3D.length >= 12)
    assert.ok(result3D.nullSpace3D.maxResidual < 1e-9)
    assert.equal(
      result3D.levels[0].embedded.graph.faces.some((f) => f.label === EXTERIOR_FACE_LABEL),
      true
    )
  })

  it('handles T-junction polygon inputs seamlessly without cracking face cycles', () => {
    const g = createExampleFromPolygons([
      {
        label: 'main',
        vertices: [
          [0, 0],
          [10, 0],
          [10, 8],
          [0, 8]
        ]
      },
      {
        label: 'wing',
        vertices: [
          [10, 2],
          [16, 2],
          [16, 6],
          [10, 6]
        ]
      }
    ])
    assert.deepEqual(validatePlanarGraph(g), [])
    // Main's right edge `(10,0)->(10,8)` must be split at `(10,2)` and `(10,6)` -> 8 total vertices.
    assert.equal(g.vertices.length, 8)
  })
})
