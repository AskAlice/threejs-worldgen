/**
 * Three.js imperative wrapper ({@link GraphGrammarModel}), watertight continuous building shell
 * extrusion, real WFC tileset decoration loader (with transient-error retry + synthetic fallback),
 * and 2D planar graph / Bézier curve debug overlay.
 *
 * Reuses the package's shared {@link AssetLibrary} and {@link InstancedSynthesisView} without
 * modifying `src/core/` or `src/three/`.
 */
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Path,
  Shape,
  ShapeGeometry,
  type Material
} from 'three/webgpu'
import type { SynthesisResult, SynthesisStatus } from '../core/base.ts'
import {
  AssetLibrary,
  loadAssetLibrary,
  loadTilesetManifest,
  mergeBakedGeometries,
  pickMaterialVariantForSeed,
  type AssetMeshPart,
  type LoadAssetLibraryOptions,
  type LoadedAsset
} from '../three/assets.ts'
import { InstancedSynthesisView, type SynthesisBatchMode } from '../three/instancing.ts'
import { createArchitecturalExample } from './examples.ts'
import { DEFAULT_SYNTHETIC_DECORATION_CATALOG, buildDecorationCatalogFromTileset, toWorld3D } from './extrude.ts'
import { DEFAULT_GRAPH_GRAMMAR_OPTIONS, GraphGrammarGenerator } from './generator.ts'
import { buildPrismaticPolyhedron3D } from './grammar-3d.ts'
import { buildGraphGrammar } from './grammar-builder.ts'
import { signedPolygonArea } from './half-edge.ts'
import { createRoofShellMaterials } from './roof-materials.ts'
import type {
  ArchitecturalExamplePreset,
  CompiledGraphGrammar,
  DecorationCatalogMapping,
  EmbeddedPlanarGraph,
  ExtrudedBuildingSpec,
  GrammarBuildOptions,
  GraphGrammarOptions,
  GraphGrammarPayload,
  PlanarGraph,
  Vec2
} from './types.ts'

/** Options for {@link GraphGrammarModel}. */
export interface GraphGrammarModelOptions extends GraphGrammarOptions {
  /** Whether rendered meshes cast shadows (default `true`). */
  castShadow: boolean
  /** Whether rendered meshes receive shadows (default `true`). */
  receiveShadow: boolean
  /** Whether frustum culling is enabled (default `true`). */
  frustumCulled: boolean
  /** Draw-call batching mode for decorative placements (`'merged'` default or `'instanced'`). */
  batchMode: SynthesisBatchMode
  /** `KHR_materials_variants` palette (`'auto'` selects per seed, or `'default' | 'brownstone' | 'limestone' | 'industrial'`). */
  materialVariant: string
  /** Whether to render decorative tile/module placements via `InstancedSynthesisView` (default `true`). */
  showDecorations: boolean
  /** Whether to render the 2D planar graph edges/curves & vertices overlay on the ground plane (default `false`). */
  showGraphOverlay: boolean
}

/** Default options for {@link GraphGrammarModel}. */
export const DEFAULT_GRAPH_GRAMMAR_MODEL_OPTIONS: GraphGrammarModelOptions = {
  ...DEFAULT_GRAPH_GRAMMAR_OPTIONS,
  castShadow: true,
  receiveShadow: true,
  frustumCulled: true,
  batchMode: 'merged',
  materialVariant: 'auto',
  showDecorations: true,
  showGraphOverlay: false
}

/** Summary telemetry reported by {@link GraphGrammarModel.stats}. */
export interface GraphGrammarModelStats {
  readonly status: SynthesisStatus
  readonly solveMs: number
  readonly steps: number
  readonly backtracks: number
  readonly restarts: number
  readonly vertices: number
  readonly halfEdges: number
  readonly boundedFaces: number
  readonly nullSpaceDim: number
  readonly grammarRules: number
  readonly primitives: number
  readonly geometrySamples: number
  readonly placements: number
  readonly drawCalls: number
  readonly instances: number
  readonly materialVariant: string
  readonly usedFallbackAssets: boolean
}

interface PaletteColors {
  readonly masonry: string
  readonly plinth: string
  readonly trim: string
  readonly roof: string
  readonly mansard: string
  readonly courtyard: string
  readonly frame: string
  readonly glass: string
}

const VARIANT_PALETTES: Record<string, PaletteColors> = {
  default: {
    masonry: '#b8947a',
    plinth: '#6e6a64',
    trim: '#cfc6b8',
    roof: '#4b4e52',
    mansard: '#414952',
    courtyard: '#9b968c',
    frame: '#3d3935',
    glass: '#2d3f4d'
  },
  brownstone: {
    masonry: '#875644',
    plinth: '#5e4b42',
    trim: '#a98d78',
    roof: '#464544',
    mansard: '#3c4047',
    courtyard: '#8e867c',
    frame: '#332824',
    glass: '#263643'
  },
  limestone: {
    masonry: '#cfc5b2',
    plinth: '#847e74',
    trim: '#e2dacb',
    roof: '#56595d',
    mansard: '#4d5861',
    courtyard: '#aca69b',
    frame: '#494744',
    glass: '#304352'
  },
  industrial: {
    masonry: '#9a7e6e',
    plinth: '#585c60',
    trim: '#7d8287',
    roof: '#3f4348',
    mansard: '#394048',
    courtyard: '#7e8182',
    frame: '#2b2f33',
    glass: '#253540'
  }
}

function getPaletteColors(variant: string): PaletteColors {
  return VARIANT_PALETTES[variant] ?? VARIANT_PALETTES.default
}

/** Build a procedural corner pilaster asset (`gram_corner_pilaster`) that bridges arbitrary continuous wall angles. */
function buildCornerPilasterAsset(trimMat: Material, variantTrimMats?: Record<string, Material>): LoadedAsset {
  // Subtle octagonal architectural column spanning y ∈ [0, 3.2] with capital and base molding.
  const shaft = new CylinderGeometry(0.24, 0.27, 3.2, 8)
  shaft.translate(0, 1.6, 0)
  const base = new CylinderGeometry(0.32, 0.34, 0.24, 8)
  base.translate(0, 0.12, 0)
  const cap = new CylinderGeometry(0.32, 0.25, 0.22, 8)
  cap.translate(0, 3.09, 0)
  const merged = mergeBakedGeometries([
    { geometry: shaft, matrix: new Matrix4() },
    { geometry: base, matrix: new Matrix4() },
    { geometry: cap, matrix: new Matrix4() }
  ])
  shaft.dispose()
  base.dispose()
  cap.dispose()
  if (!merged) {
    throw new Error('Failed to merge corner pilaster geometry')
  }

  return {
    id: 'gram_corner_pilaster',
    parts: [
      {
        geometry: merged,
        material: trimMat,
        localMatrix: new Matrix4(),
        variantMaterials: variantTrimMats
      }
    ],
    ownedGeometries: [merged],
    ownedMaterials: []
  }
}

/**
 * Create a self-contained procedural architectural {@link AssetLibrary} for graph-grammar facades,
 * balconies, entrances, cornices, corner pilasters, and rooftop equipment (used as zero-network
 * synthetic fallback and in Node tests).
 */
export function createSyntheticGrammarAssetLibrary(): AssetLibrary {
  const matWall = new MeshStandardNodeMaterial({ color: '#b79177', roughness: 0.88, metalness: 0.02 })
  const matGround = new MeshStandardNodeMaterial({ color: '#8f887d', roughness: 0.9, metalness: 0.02 })
  const matTrim = new MeshStandardNodeMaterial({ color: '#d5cdc0', roughness: 0.8, metalness: 0.03 })
  const matFrame = new MeshStandardNodeMaterial({ color: '#393735', roughness: 0.55, metalness: 0.22 })
  const matGlass = new MeshStandardNodeMaterial({ color: '#293e4f', roughness: 0.14, metalness: 0.35 })
  const matMetal = new MeshStandardNodeMaterial({ color: '#787e84', roughness: 0.52, metalness: 0.55 })
  const matSolar = new MeshStandardNodeMaterial({ color: '#1d2d45', roughness: 0.22, metalness: 0.45 })

  const variantWallMats: Record<string, Material> = {}
  const variantTrimMats: Record<string, Material> = {}
  for (const [name, pal] of Object.entries(VARIANT_PALETTES)) {
    variantWallMats[name] = new MeshStandardNodeMaterial({ color: pal.masonry, roughness: 0.88, metalness: 0.02 })
    variantTrimMats[name] = new MeshStandardNodeMaterial({ color: pal.trim, roughness: 0.8, metalness: 0.03 })
  }

  const sharedMats: Material[] = [
    matWall,
    matGround,
    matTrim,
    matFrame,
    matGlass,
    matMetal,
    matSolar,
    ...Object.values(variantWallMats),
    ...Object.values(variantTrimMats)
  ]

  const makeBox = (w: number, h: number, d: number, x: number, y: number, z: number): BufferGeometry => {
    const g = new BoxGeometry(w, h, d)
    g.translate(x, y, z)
    return g
  }

  const makeAsset = (
    id: string,
    groups: readonly {
      mat: Material
      variantMats?: Record<string, Material>
      boxes: readonly (readonly [number, number, number, number, number, number])[]
    }[]
  ): LoadedAsset => {
    const parts: AssetMeshPart[] = []
    const ownedGeometries: BufferGeometry[] = []
    for (const grp of groups) {
      const geos = grp.boxes.map(([w, h, d, x, y, z]) => makeBox(w, h, d, x, y, z))
      const merged = mergeBakedGeometries(geos.map((g) => ({ geometry: g, matrix: new Matrix4() })))
      for (const g of geos) g.dispose()
      if (!merged) continue
      ownedGeometries.push(merged)
      parts.push({
        geometry: merged,
        material: grp.mat,
        localMatrix: new Matrix4(),
        variantMaterials: grp.variantMats
      })
    }
    return { id, parts, ownedGeometries, ownedMaterials: [] }
  }

  // Facade plane sits at z = +1.32 (matching real WFC tileset convention!).
  const assets: LoadedAsset[] = [
    makeAsset('gram_ground_plain', [
      { mat: matGround, boxes: [[3.0, 3.2, 0.4, 0, 1.6, 1.12]] },
      {
        mat: matTrim,
        variantMats: variantTrimMats,
        boxes: [
          [3.0, 0.24, 0.52, 0, 0.12, 1.16],
          [3.0, 0.16, 0.5, 0, 3.12, 1.16]
        ]
      }
    ]),
    makeAsset('gram_ground_window', [
      { mat: matGround, boxes: [[3.0, 3.2, 0.4, 0, 1.6, 1.12]] },
      {
        mat: matTrim,
        variantMats: variantTrimMats,
        boxes: [
          [3.0, 0.24, 0.52, 0, 0.12, 1.16],
          [1.65, 0.14, 0.22, 0, 0.86, 1.32],
          [1.65, 0.18, 0.22, 0, 2.66, 1.32]
        ]
      },
      { mat: matFrame, boxes: [[1.52, 1.72, 0.14, 0, 1.75, 1.31]] },
      { mat: matGlass, boxes: [[1.32, 1.52, 0.08, 0, 1.75, 1.35]] }
    ]),
    makeAsset('gram_ground_storefront', [
      { mat: matGround, boxes: [[3.0, 3.2, 0.4, 0, 1.6, 1.12]] },
      { mat: matTrim, variantMats: variantTrimMats, boxes: [[3.0, 0.22, 0.52, 0, 3.09, 1.18]] },
      { mat: matFrame, boxes: [[2.42, 2.38, 0.18, 0, 1.42, 1.32]] },
      { mat: matGlass, boxes: [[2.22, 2.12, 0.1, 0, 1.44, 1.37]] }
    ]),
    makeAsset('gram_ground_entrance', [
      { mat: matGround, boxes: [[3.0, 3.2, 0.4, 0, 1.6, 1.12]] },
      {
        mat: matTrim,
        variantMats: variantTrimMats,
        boxes: [
          [2.05, 0.26, 0.42, 0, 2.75, 1.38],
          [0.24, 2.7, 0.34, -0.92, 1.35, 1.34],
          [0.24, 2.7, 0.34, 0.92, 1.35, 1.34]
        ]
      },
      { mat: matFrame, boxes: [[1.48, 2.55, 0.16, 0, 1.28, 1.32]] },
      { mat: matGlass, boxes: [[1.18, 1.85, 0.1, 0, 1.52, 1.36]] }
    ]),
    makeAsset('gram_upper_plain', [
      { mat: matWall, variantMats: variantWallMats, boxes: [[3.0, 3.2, 0.4, 0, 1.6, 1.12]] },
      { mat: matTrim, variantMats: variantTrimMats, boxes: [[3.0, 0.12, 0.46, 0, 0.06, 1.14]] }
    ]),
    makeAsset('gram_upper_window', [
      { mat: matWall, variantMats: variantWallMats, boxes: [[3.0, 3.2, 0.4, 0, 1.6, 1.12]] },
      {
        mat: matTrim,
        variantMats: variantTrimMats,
        boxes: [
          [1.68, 0.14, 0.22, 0, 0.84, 1.34],
          [1.68, 0.18, 0.22, 0, 2.58, 1.34]
        ]
      },
      {
        mat: matFrame,
        boxes: [
          [1.5, 1.64, 0.14, 0, 1.71, 1.31],
          [0.08, 1.56, 0.18, 0, 1.71, 1.34]
        ]
      },
      { mat: matGlass, boxes: [[1.34, 1.48, 0.08, 0, 1.71, 1.34]] }
    ]),
    makeAsset('gram_upper_balcony', [
      { mat: matWall, variantMats: variantWallMats, boxes: [[3.0, 3.2, 0.4, 0, 1.6, 1.12]] },
      {
        mat: matTrim,
        variantMats: variantTrimMats,
        boxes: [
          [2.1, 0.18, 0.9, 0, 0.22, 1.65],
          [1.68, 0.18, 0.22, 0, 2.62, 1.34]
        ]
      },
      {
        mat: matFrame,
        boxes: [
          [1.52, 2.28, 0.14, 0, 1.4, 1.31],
          [2.06, 0.08, 0.08, 0, 1.12, 2.04],
          [0.08, 0.85, 0.08, -0.98, 0.68, 2.04],
          [0.08, 0.85, 0.08, 0.98, 0.68, 2.04],
          [0.06, 0.85, 0.06, -0.48, 0.68, 2.04],
          [0.06, 0.85, 0.06, 0.48, 0.68, 2.04]
        ]
      },
      { mat: matGlass, boxes: [[1.34, 2.1, 0.08, 0, 1.4, 1.34]] }
    ]),
    makeAsset('gram_cornice', [
      {
        mat: matTrim,
        variantMats: variantTrimMats,
        boxes: [
          [3.04, 0.34, 0.65, 0, 0.24, 1.32],
          [3.08, 0.22, 0.86, 0, 0.52, 1.42]
        ]
      }
    ]),
    makeAsset('gram_roof_parapet', [
      { mat: matTrim, variantMats: variantTrimMats, boxes: [[3.02, 0.72, 0.36, 0, 0.36, 1.26]] }
    ]),
    makeAsset('gram_roof_hvac', [
      {
        mat: matMetal,
        boxes: [
          [1.9, 0.95, 1.4, 0, 0.48, 0],
          [0.85, 0.25, 0.85, -0.4, 1.05, 0],
          [0.65, 0.22, 0.65, 0.55, 1.02, 0.15]
        ]
      }
    ]),
    makeAsset('gram_roof_skylight', [
      { mat: matFrame, boxes: [[2.1, 0.34, 1.5, 0, 0.17, 0]] },
      { mat: matGlass, boxes: [[1.88, 0.28, 1.28, 0, 0.26, 0]] }
    ]),
    makeAsset('gram_roof_solar', [
      { mat: matMetal, boxes: [[2.0, 0.28, 1.3, 0, 0.14, 0]] },
      { mat: matSolar, boxes: [[2.2, 0.08, 1.5, 0, 0.34, 0]] }
    ]),
    buildCornerPilasterAsset(matTrim, variantTrimMats)
  ]

  return new AssetLibrary(assets, sharedMats, Object.keys(VARIANT_PALETTES))
}

/**
 * Load a real Blender WFC tileset (`/assets/wfc/tileset.json` + GLBs) for graph-grammar facade
 * decoration with automatic transient retry (safe while Blender assets re-export in dev) and
 * automatic injection of the procedural corner-pilaster asset.
 */
export async function loadGrammarDecorationLibrary(
  tilesetUrl: string,
  options?: LoadAssetLibraryOptions & {
    readonly fetch?: typeof fetch
    readonly retries?: number
    readonly materialFamily?: 'brick' | 'stone' | 'siding'
  }
): Promise<{
  readonly library: AssetLibrary
  readonly catalog: DecorationCatalogMapping
  readonly manifestName: string
}> {
  const retries = Math.max(1, options?.retries ?? 3)
  let lastError: unknown = null

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const manifest = await loadTilesetManifest(tilesetUrl, { fetch: options?.fetch })
      const catalog = buildDecorationCatalogFromTileset(manifest, options?.materialFamily ?? 'brick')

      // Load ONLY the tiles referenced by the decoration catalog (fast, lean memory!).
      const neededIds = new Set<string>([
        ...catalog.groundPlain,
        ...catalog.groundWindow,
        ...catalog.groundStorefront,
        ...catalog.groundEntrance,
        ...catalog.upperPlain,
        ...catalog.upperWindow,
        ...catalog.upperBalcony,
        ...catalog.cornice,
        ...catalog.roofEdge,
        ...catalog.roofProps
      ])
      const subsetManifest = {
        ...manifest,
        tiles: manifest.tiles.filter((t) => neededIds.has(t.id))
      }
      const defaultBase = tilesetUrl.includes('/') ? tilesetUrl.slice(0, tilesetUrl.lastIndexOf('/') + 1) : ''
      const library = await loadAssetLibrary(subsetManifest, {
        ...options,
        baseUrl: options?.baseUrl ?? defaultBase
      })

      // Add procedural corner pilaster matching each KHR_materials_variants palette.
      const variantTrimMats: Record<string, Material> = {}
      for (const [name, pal] of Object.entries(VARIANT_PALETTES)) {
        variantTrimMats[name] = new MeshStandardNodeMaterial({ color: pal.trim, roughness: 0.82, metalness: 0.03 })
      }
      const baseTrimMat = variantTrimMats.default
      const pilaster = buildCornerPilasterAsset(baseTrimMat, variantTrimMats)
      library.set({
        ...pilaster,
        ownedMaterials: Object.values(variantTrimMats)
      })

      return { library, catalog, manifestName: manifest.name }
    } catch (err) {
      lastError = err
      if (attempt + 1 < retries) {
        const delayMs = 250 * 2 ** attempt
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

// ---------------------------------------------------------------------------
// Watertight Continuous Extruded Shell & 2D Graph Overlay
// ---------------------------------------------------------------------------

/** Build a `THREE.Shape` in the 2D synthesis plane `(x, y)` (rotated into XZ when mounted). */
function contourToShape(outer: readonly Vec2[], holes: readonly (readonly Vec2[])[]): Shape {
  const ccw = signedPolygonArea(outer) >= 0 ? outer : [...outer].reverse()
  const shape = new Shape()
  shape.moveTo(ccw[0][0], ccw[0][1])
  for (let i = 1; i < ccw.length; i++) {
    shape.lineTo(ccw[i][0], ccw[i][1])
  }
  shape.closePath()

  for (const hole of holes) {
    if (hole.length < 3) continue
    const cw = signedPolygonArea(hole) <= 0 ? hole : [...hole].reverse()
    const path = new Path()
    path.moveTo(cw[0][0], cw[0][1])
    for (let i = 1; i < cw.length; i++) {
      path.lineTo(cw[i][0], cw[i][1])
    }
    path.closePath()
    shape.holes.push(path)
  }
  return shape
}

/**
 * Build sloped (`roof_slope`) and optional flat crown (`roof_flat`) `BufferGeometry` meshes from a
 * 3D `PolyhedralExample3D` for mansard or hipped roof caps, with exact world-metre slope-aligned
 * UVs (`U` horizontal along each eave, `V` up-slope from `topY`) so slate courses and standing-seam
 * metal ribs wrap cleanly around arbitrary 45°/60°/90°/120° hip angles.
 */
function buildRoofPolyhedronGeometries(
  contour: readonly Vec2[],
  topY: number,
  roofRule: 'mansard' | 'hip',
  capHeight: number
): {
  readonly slopeGeometry: BufferGeometry
  readonly crownGeometry: BufferGeometry | null
} {
  const poly = buildPrismaticPolyhedron3D(contour, 0, topY, roofRule, capHeight)
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  let crownPts2D: Vec2[] | null = null

  for (const face of poly.faces) {
    if (face.label === 'roof_flat') {
      // Triangulate non-convex flat crown deck via earcut (`ShapeGeometry`) to avoid diagonal creases.
      crownPts2D = face.vertexIndices.map((idx) => {
        const p = poly.vertices[idx]
        return [p[0], -p[2]] as Vec2
      })
      continue
    }
    if (face.label !== 'roof_slope') continue
    const idxs = face.vertexIndices
    if (idxs.length < 3) continue
    const [nx, ny, nz] = face.normal
    const hLen = Math.hypot(nx, nz)
    // Right-handed slope basis `(uDir, vDir, n)`: `uDir` horizontal along eave, `vDir` pointing up-slope.
    const ux = hLen > 1e-5 ? nz / hLen : 1
    const uz = hLen > 1e-5 ? -nx / hLen : 0
    // `vDir = n × uDir`: y component is `nz * ux - nx * uz = hLen`.
    const vSlopeY = Math.max(0.25, hLen)

    const p0 = poly.vertices[idxs[0]]
    const u0 = p0[0] * ux + p0[2] * uz
    const v0 = (p0[1] - topY) / vSlopeY

    for (let i = 1; i < idxs.length - 1; i++) {
      const p1 = poly.vertices[idxs[i]]
      const p2 = poly.vertices[idxs[i + 1]]
      const u1 = p1[0] * ux + p1[2] * uz
      const v1 = (p1[1] - topY) / vSlopeY
      const u2 = p2[0] * ux + p2[2] * uz
      const v2 = (p2[1] - topY) / vSlopeY

      positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
      uvs.push(u0, v0, u1, v1, u2, v2)
    }
  }

  const slopeGeometry = new BufferGeometry()
  slopeGeometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  slopeGeometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  slopeGeometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  slopeGeometry.computeBoundingBox()
  slopeGeometry.computeBoundingSphere()

  let crownGeometry: BufferGeometry | null = null
  if (crownPts2D && crownPts2D.length >= 3) {
    const crownShape = contourToShape(crownPts2D, [])
    const crownGeo = new ShapeGeometry(crownShape, 1)
    crownGeo.rotateX(-Math.PI / 2)
    crownGeo.translate(0, topY + capHeight, 0)
    crownGeo.computeVertexNormals()
    crownGeo.computeBoundingBox()
    crownGeo.computeBoundingSphere()
    crownGeometry = crownGeo
  }

  return { slopeGeometry, crownGeometry }
}

/** Apply exact world-metre box-projected UVs to a local-space `BoxGeometry` before placement. */
function applyMetricBoxUVs(geo: BufferGeometry): void {
  const pos = geo.getAttribute('position')
  const norm = geo.getAttribute('normal')
  const uv = geo.getAttribute('uv')
  if (!pos || !norm || !uv) return
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const ax = Math.abs(norm.getX(i))
    const ay = Math.abs(norm.getY(i))
    const az = Math.abs(norm.getZ(i))
    if (ay >= ax && ay >= az) {
      uv.setXY(i, x, z)
    } else if (az >= ax) {
      uv.setXY(i, x, y)
    } else {
      uv.setXY(i, z, y)
    }
  }
  uv.needsUpdate = true
}

/**
 * Build the watertight continuous extruded architectural shell for an {@link ExtrudedBuildingSpec}
 * (ground plinth, continuous masonry volume, textured flat roof decks, brushed-stone parapets,
 * paved courtyards, and textured slate / standing-seam mansard or hip roof caps). Returns the
 * group plus all owned geometries/materials for disposal.
 */
export function buildExtrudedShellGroup(
  building: ExtrudedBuildingSpec,
  variant: string,
  shadowOpts: { castShadow: boolean; receiveShadow: boolean }
): {
  readonly group: Group
  readonly geometries: readonly BufferGeometry[]
  readonly materials: readonly Material[]
} {
  const pal = getPaletteColors(variant)
  const group = new Group()
  group.name = 'ExtrudedBuildingShell'
  const geometries: BufferGeometry[] = []

  const roofMats = createRoofShellMaterials(variant)
  const matMasonry = new MeshStandardNodeMaterial({ color: pal.masonry, roughness: 0.9, metalness: 0.02 })
  const matPlinth = new MeshStandardNodeMaterial({ color: pal.plinth, roughness: 0.92, metalness: 0.03 })
  const matTrim = roofMats.trim
  const matRoof = roofMats.flatRoof
  const matMansard = roofMats.mansardRoof
  const matCourtyard = roofMats.courtyard
  const materials: Material[] = [matMasonry, matPlinth, matTrim, matRoof, matMansard, matCourtyard]

  const addExtruded = (shape: Shape, baseY: number, depth: number, material: Material, bevel = false): void => {
    const geo = new ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel,
      bevelThickness: bevel ? 0.05 : 0,
      bevelSize: bevel ? 0.06 : 0,
      bevelSegments: 1,
      curveSegments: 1
    })
    // Rotate Shape XY (+Z extrusion) into Three.js XZ (+Y extrusion):
    // `(x, y, z)` -> `(x, z, -y)` via `rotateX(-PI/2)`.
    geo.rotateX(-Math.PI / 2)
    geo.translate(0, baseY, 0)
    geo.computeVertexNormals()
    geometries.push(geo)
    const mesh = new Mesh(geo, material)
    mesh.castShadow = shadowOpts.castShadow
    mesh.receiveShadow = shadowOpts.receiveShadow
    group.add(mesh)
  }

  for (const vol of building.volumes) {
    if (vol.outerContour.length < 3) continue
    const shape = contourToShape(vol.outerContour, vol.holeContours)

    if (vol.isOpen || vol.floors <= 0) {
      // Paved courtyard / plaza slab.
      addExtruded(shape, 0.01, 0.14, matCourtyard, false)
      continue
    }

    // 1. Ground plinth.
    addExtruded(shape, 0, building.plinthHeight, matPlinth, false)

    // 2. Main watertight masonry core.
    const bodyHeight = Math.max(0.5, vol.height - building.plinthHeight)
    addExtruded(shape, building.plinthHeight, bodyHeight, matMasonry, false)

    // 3. Roof crown & textured built-up flat roof deck:
    //    Ensure the cornice band sits strictly below the roof membrane top so the dark textured
    //    flat roof deck is always cleanly exposed (never buried by the cornice bevel).
    if (vol.roofStyle === 'mansard' || vol.roofStyle === 'hip') {
      addExtruded(shape, vol.height - 0.16, 0.14, matTrim, true)
      addExtruded(shape, vol.height - 0.02, 0.1, matRoof, false)

      const { slopeGeometry, crownGeometry } = buildRoofPolyhedronGeometries(
        vol.outerContour,
        vol.height + 0.08,
        vol.roofStyle,
        Math.min(2.1, building.floorHeight * 0.62)
      )
      geometries.push(slopeGeometry)
      const slopeMesh = new Mesh(slopeGeometry, matMansard)
      slopeMesh.castShadow = shadowOpts.castShadow
      slopeMesh.receiveShadow = shadowOpts.receiveShadow
      group.add(slopeMesh)

      if (crownGeometry) {
        geometries.push(crownGeometry)
        const crownMesh = new Mesh(crownGeometry, matRoof)
        crownMesh.castShadow = shadowOpts.castShadow
        crownMesh.receiveShadow = shadowOpts.receiveShadow
        group.add(crownMesh)
      }
    } else {
      // Subtle cornice band strictly below roof membrane top (`[height - 0.27, height - 0.02]`).
      addExtruded(shape, vol.height - 0.22, 0.15, matTrim, true)
      // Dark textured built-up membrane / gravel roof deck cleanly exposed at `height + 0.12`.
      addExtruded(shape, vol.height - 0.02, 0.14, matRoof, false)
    }
  }

  // 5. Continuous parapet walls along every top roof perimeter segment (straight AND curved!),
  //    with slightly extended overlap + corner coping posts so non-90° (45°/60°/120°) bends miter cleanly.
  const parapetThick = 0.3
  for (const seg of building.facadeSegments) {
    const topY = seg.endFloor * building.floorHeight
    const geo = new BoxGeometry(seg.length + 0.34, building.parapetHeight, parapetThick)
    applyMetricBoxUVs(geo)
    const n3x = seg.outwardNormal[0]
    const n3z = -seg.outwardNormal[1]
    const ry = Math.atan2(n3x, n3z)
    const midX = (seg.start[0] + seg.end[0]) * 0.5 - n3x * (parapetThick * 0.25)
    const midZ = -((seg.start[1] + seg.end[1]) * 0.5) - n3z * (parapetThick * 0.25)
    geo.rotateY(ry)
    geo.translate(midX, topY + building.parapetHeight * 0.5, midZ)
    geometries.push(geo)
    const mesh = new Mesh(geo, matTrim)
    mesh.castShadow = shadowOpts.castShadow
    mesh.receiveShadow = shadowOpts.receiveShadow
    group.add(mesh)
  }

  return { group, geometries, materials }
}

/**
 * Build a crisp 2D schematic overlay of the solved planar graph (edges/curves + vertex markers)
 * suspended cleanly above the building roofline plus a ground-plane perimeter frame so the
 * underlying half-edge graph and Bézier curves stay unobstructed in demos and screenshots.
 */
export function buildPlanarGraphOverlay(
  embedded: EmbeddedPlanarGraph,
  roofElevation = 0
): {
  readonly group: Group
  readonly geometries: readonly BufferGeometry[]
  readonly materials: readonly Material[]
} {
  const group = new Group()
  group.name = 'PlanarGraphOverlay'
  const geometries: BufferGeometry[] = []
  const matEdge = new LineBasicMaterial({ color: new Color('#19c2ff') })
  const matCurve = new LineBasicMaterial({ color: new Color('#ffb833') })
  const matDrop = new LineBasicMaterial({ color: new Color('#4f8fa8') })
  const matVertex = new MeshStandardNodeMaterial({ color: '#ff5252', roughness: 0.35, metalness: 0.1 })
  const materials: Material[] = [matEdge, matCurve, matDrop, matVertex]

  const yLift = roofElevation > 0.5 ? roofElevation + 1.9 : 0.12
  for (const curve of embedded.edgeCurves.values()) {
    const pts: number[] = []
    for (const p of curve.points) {
      const w = toWorld3D(p, yLift)
      pts.push(w[0], w[1], w[2])
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(pts, 3))
    geometries.push(geo)
    const line = new Line(geo, Math.abs(curve.bulge) > 1e-4 ? matCurve : matEdge)
    group.add(line)
  }

  // Vertex pins at graph vertices on the floating schematic plane + thin vertical plumb lines.
  const pinGeo = new CylinderGeometry(0.24, 0.24, 0.36, 12)
  geometries.push(pinGeo)
  for (const v of embedded.graph.vertices) {
    const m = new Mesh(pinGeo, matVertex)
    const [wx, wy, wz] = toWorld3D(v.position, yLift)
    m.position.set(wx, wy, wz)
    group.add(m)

    if (roofElevation > 0.5) {
      const plumbGeo = new BufferGeometry()
      plumbGeo.setAttribute('position', new Float32BufferAttribute([wx, 0.05, wz, wx, yLift - 0.18, wz], 3))
      geometries.push(plumbGeo)
      group.add(new Line(plumbGeo, matDrop))
    }
  }

  // Outer footprint bounding highlight loop on the ground plane (closed `Line` for WebGPURenderer).
  const [minX, minY, maxX, maxY] = embedded.bounds2D
  const pad = 1.2
  const boxPts = [
    ...toWorld3D([minX - pad, minY - pad], 0.05),
    ...toWorld3D([maxX + pad, minY - pad], 0.05),
    ...toWorld3D([maxX + pad, maxY + pad], 0.05),
    ...toWorld3D([minX - pad, maxY + pad], 0.05),
    ...toWorld3D([minX - pad, minY - pad], 0.05)
  ]
  const boxGeo = new BufferGeometry()
  boxGeo.setAttribute('position', new Float32BufferAttribute(boxPts, 3))
  geometries.push(boxGeo)
  group.add(new Line(boxGeo, matEdge))

  return { group, geometries, materials }
}

/**
 * Imperative three.js wrapper combining {@link GraphGrammarGenerator}, watertight continuous
 * extrusion, and shared {@link InstancedSynthesisView} tile/module decoration.
 *
 * Follows repo conventions: parametric JSON options, `set`/`reset`, `.object`, `update()`,
 * `dispose()`, `stats()`, and `static createWithFallback()`.
 */
export class GraphGrammarModel {
  /** Root `Group` to add to your three.js scene. */
  readonly object: Group
  /** Pure-TS grid-free graph grammar generator. */
  readonly generator: GraphGrammarGenerator
  /** Shared per-material batched view rendering decorative facade/roof modules. */
  readonly view: InstancedSynthesisView
  /** Active asset library (real Blender tileset GLBs or synthetic architectural library). */
  readonly library: AssetLibrary
  /** Whether synthetic fallback assets were used instead of real GLBs. */
  readonly usedFallbackAssets: boolean

  private readonly ownsLibrary: boolean
  private readonly shellContainer: Group
  private readonly overlayContainer: Group
  private shellGeos: BufferGeometry[] = []
  private shellMats: Material[] = []
  private overlayGeos: BufferGeometry[] = []
  private overlayMats: Material[] = []
  private currentOptions: GraphGrammarModelOptions
  private lastResult: SynthesisResult<GraphGrammarPayload> | null = null
  private isDisposed = false

  constructor(
    source: CompiledGraphGrammar | PlanarGraph | readonly PlanarGraph[] | ArchitecturalExamplePreset,
    library: AssetLibrary,
    options?: Partial<GraphGrammarModelOptions>,
    buildOptions?: GrammarBuildOptions,
    ownsLibrary = false,
    usedFallbackAssets = false
  ) {
    this.library = library
    this.ownsLibrary = ownsLibrary
    this.usedFallbackAssets = usedFallbackAssets
    this.currentOptions = {
      ...DEFAULT_GRAPH_GRAMMAR_MODEL_OPTIONS,
      ...options,
      curvedEdges: {
        ...DEFAULT_GRAPH_GRAMMAR_MODEL_OPTIONS.curvedEdges,
        ...options?.curvedEdges
      },
      extrusion: {
        ...DEFAULT_GRAPH_GRAMMAR_MODEL_OPTIONS.extrusion,
        ...options?.extrusion
      }
    }

    this.generator = new GraphGrammarGenerator(source, this.currentOptions, buildOptions)
    this.object = new Group()
    this.object.name = `GraphGrammarModel(${this.generator.grammar.name})`

    this.shellContainer = new Group()
    this.shellContainer.name = 'ShellContainer'
    this.overlayContainer = new Group()
    this.overlayContainer.name = 'OverlayContainer'

    this.view = new InstancedSynthesisView({
      castShadow: this.currentOptions.castShadow,
      receiveShadow: this.currentOptions.receiveShadow,
      frustumCulled: this.currentOptions.frustumCulled,
      batchMode: this.currentOptions.batchMode,
      materialVariant: this.resolveMaterialVariant()
    })

    this.object.add(this.shellContainer, this.view.object, this.overlayContainer)
    this.solve()
  }

  /**
   * Async factory that attempts to load real Blender WFC tileset GLBs (with retry) and
   * automatically falls back to {@link createSyntheticGrammarAssetLibrary} when unavailable.
   */
  static async createWithFallback(
    source: CompiledGraphGrammar | PlanarGraph | readonly PlanarGraph[] | ArchitecturalExamplePreset,
    tilesetUrls: readonly string[] | null,
    options?: Partial<GraphGrammarModelOptions>,
    buildOptions?: GrammarBuildOptions,
    loaderOptions?: LoadAssetLibraryOptions & { readonly fetch?: typeof fetch; readonly retries?: number }
  ): Promise<{ readonly model: GraphGrammarModel; readonly usedFallback: boolean }> {
    if (tilesetUrls && tilesetUrls.length > 0) {
      for (const url of tilesetUrls) {
        try {
          const { library, catalog } = await loadGrammarDecorationLibrary(url, loaderOptions)
          const model = new GraphGrammarModel(
            source,
            library,
            { ...options, decorationCatalog: options?.decorationCatalog ?? catalog },
            buildOptions,
            true,
            false
          )
          return { model, usedFallback: false }
        } catch {
          // Try next URL or fall back cleanly to synthetic library.
        }
      }
    }

    const library = createSyntheticGrammarAssetLibrary()
    const model = new GraphGrammarModel(
      source,
      library,
      { ...options, decorationCatalog: options?.decorationCatalog ?? DEFAULT_SYNTHETIC_DECORATION_CATALOG },
      buildOptions,
      true,
      true
    )
    return { model, usedFallback: true }
  }

  /** Current effective options snapshot. */
  get options(): Readonly<GraphGrammarModelOptions> {
    return this.currentOptions
  }

  /** Last synthesis result. */
  get result(): SynthesisResult<GraphGrammarPayload> | null {
    return this.lastResult
  }

  /** Active resolved `KHR_materials_variants` palette name. */
  get activeMaterialVariant(): string {
    return this.resolveMaterialVariant()
  }

  private resolveMaterialVariant(): string {
    const req = this.currentOptions.materialVariant
    if (req && req !== 'auto') return req
    if (this.library.materialVariants.length > 0) {
      return pickMaterialVariantForSeed(this.currentOptions.seed, this.library.materialVariants)
    }
    return pickMaterialVariantForSeed(this.currentOptions.seed, Object.keys(VARIANT_PALETTES))
  }

  /** Re-run synthesis and rebuild the 3D shell, decorative placements, and overlay. */
  solve(override?: Partial<GraphGrammarModelOptions>): SynthesisResult<GraphGrammarPayload> {
    if (override) {
      this.currentOptions = {
        ...this.currentOptions,
        ...override,
        curvedEdges: override.curvedEdges
          ? { ...this.currentOptions.curvedEdges, ...override.curvedEdges }
          : this.currentOptions.curvedEdges,
        extrusion: override.extrusion
          ? { ...this.currentOptions.extrusion, ...override.extrusion }
          : this.currentOptions.extrusion
      }
    }
    this.generator.set(this.currentOptions)
    const res = this.generator.solve()
    this.lastResult = res
    this.rebuildVisuals(res)
    return res
  }

  /**
   * Perform a live continuous **parallel morph** along the solved graph's null-space basis
   * without changing topology or re-deriving rules.
   */
  morph(modeWeights: readonly number[]): boolean {
    if (this.lastResult?.status !== 'solved') return false
    const morphed = this.generator.morph(this.lastResult.payload, modeWeights, this.currentOptions.seed)
    if (!morphed) return false
    this.lastResult = morphed
    this.rebuildVisuals(morphed)
    return true
  }

  /** Update options and regenerate (or rebuild visuals only when display toggles change). */
  set(partial: Partial<GraphGrammarModelOptions>): this {
    const prev = this.currentOptions
    this.currentOptions = {
      ...prev,
      ...partial,
      curvedEdges: partial.curvedEdges ? { ...prev.curvedEdges, ...partial.curvedEdges } : prev.curvedEdges,
      extrusion: partial.extrusion ? { ...prev.extrusion, ...partial.extrusion } : prev.extrusion
    }

    const keys = Object.keys(partial)
    const visualOnly =
      keys.length > 0 &&
      keys.every(
        (k) =>
          k === 'showDecorations' ||
          k === 'showGraphOverlay' ||
          k === 'materialVariant' ||
          k === 'castShadow' ||
          k === 'receiveShadow' ||
          k === 'frustumCulled' ||
          k === 'batchMode'
      )

    if (visualOnly && this.lastResult) {
      this.rebuildVisuals(this.lastResult)
    } else {
      this.solve()
    }
    return this
  }

  /** Reset options back to defaults with optional overrides. */
  reset(options?: Partial<GraphGrammarModelOptions>): this {
    this.currentOptions = {
      ...DEFAULT_GRAPH_GRAMMAR_MODEL_OPTIONS,
      decorationCatalog: this.currentOptions.decorationCatalog,
      ...options
    }
    this.solve()
    return this
  }

  /** Per-frame update hook (no-op; reserved for repo model interface parity). */
  update(_dt?: number): void {
    // Static geometry until `set()` / `morph()` / `solve()` is called.
  }

  /** Return summary telemetry for HUDs and diagnostics. */
  stats(): GraphGrammarModelStats {
    const res = this.lastResult
    const emb = res?.payload.embedded
    return {
      status: res?.status ?? 'contradiction',
      solveMs: res?.stats.elapsedMs ?? 0,
      steps: res?.stats.steps ?? 0,
      backtracks: res?.stats.backtracks ?? 0,
      restarts: res?.stats.restarts ?? 0,
      vertices: emb?.graph.vertices.length ?? 0,
      halfEdges: emb?.graph.halfEdges.length ?? 0,
      boundedFaces: emb ? emb.graph.faces.filter((f) => !f.isExterior).length : 0,
      nullSpaceDim: emb?.nullSpace.dimension ?? 0,
      grammarRules: res?.payload.grammarRuleCount ?? this.generator.grammar.rules.length,
      primitives: res?.payload.primitiveCount ?? this.generator.grammar.primitives.length,
      geometrySamples: emb?.geometrySamples ?? 0,
      placements: res?.placements.length ?? 0,
      drawCalls: this.view.drawCallCount + this.shellContainer.children.length,
      instances: this.view.instanceCount,
      materialVariant: this.resolveMaterialVariant(),
      usedFallbackAssets: this.usedFallbackAssets
    }
  }

  private clearShell(): void {
    this.shellContainer.clear()
    for (const g of this.shellGeos) g.dispose()
    for (const m of this.shellMats) m.dispose()
    this.shellGeos = []
    this.shellMats = []
  }

  private clearOverlay(): void {
    this.overlayContainer.clear()
    for (const g of this.overlayGeos) g.dispose()
    for (const m of this.overlayMats) m.dispose()
    this.overlayGeos = []
    this.overlayMats = []
  }

  private rebuildVisuals(res: SynthesisResult<GraphGrammarPayload>): void {
    this.clearShell()
    this.clearOverlay()

    const variant = this.resolveMaterialVariant()
    const shell = buildExtrudedShellGroup(res.payload.building, variant, {
      castShadow: this.currentOptions.castShadow,
      receiveShadow: this.currentOptions.receiveShadow
    })
    this.shellContainer.add(shell.group)
    this.shellGeos = [...shell.geometries]
    this.shellMats = [...shell.materials]

    this.view.setRenderOptions({
      castShadow: this.currentOptions.castShadow,
      receiveShadow: this.currentOptions.receiveShadow,
      frustumCulled: this.currentOptions.frustumCulled,
      batchMode: this.currentOptions.batchMode,
      materialVariant: variant
    })

    if (this.currentOptions.showDecorations) {
      this.view.setPlacements(res.placements, this.library, { materialVariant: variant })
    } else {
      this.view.setPlacements([], this.library, { materialVariant: variant })
    }

    if (this.currentOptions.showGraphOverlay) {
      const maxH = res.payload.building.volumes.reduce((m, v) => Math.max(m, v.height), 0)
      const overlay = buildPlanarGraphOverlay(res.payload.embedded, maxH)
      this.overlayContainer.add(overlay.group)
      this.overlayGeos = [...overlay.geometries]
      this.overlayMats = [...overlay.materials]
    }
  }

  /** Dispose all GPU resources owned by this model (idempotent). */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    this.clearShell()
    this.clearOverlay()
    this.view.dispose()
    if (this.ownsLibrary) {
      this.library.dispose()
    }
  }
}

/**
 * Convenience helper to compile an architectural preset into a {@link CompiledGraphGrammar}.
 */
export function compileArchitecturalGrammar(
  preset: ArchitecturalExamplePreset,
  buildOptions?: GrammarBuildOptions
): CompiledGraphGrammar {
  return buildGraphGrammar(createArchitecturalExample(preset), buildOptions, preset)
}
