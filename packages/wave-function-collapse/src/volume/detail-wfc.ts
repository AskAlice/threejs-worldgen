/**
 * Detail WFC domain-builder adapter, 16×8×16 chunking, and incremental local re-solve.
 *
 * Reuses ticket 42's {@link WaveFunctionCollapseSolver} directly by compiling a {@link ConfigSetManifest}
 * into a compact {@link CompiledTileset} over subtypes × allowed cosmetic transforms, pre-collapsing
 * single-candidate spots, enforcing sockets/tags/weights/region rules, and performing fast local
 * incremental re-solves (affected spots + 1-spot margin, neighbors pinned, widening on contradiction).
 *
 * Zero three.js imports.
 */
import type { CompiledTileset, ExpandedPrototype } from '../core/adjacency.ts'
import type { SynthesisConstraint, SynthesisPlacement, SynthesisStatus, Vec3 } from '../core/base.ts'
import {
  EMPTY_SOCKET,
  FACES,
  OPPOSITE_FACE,
  RESERVED_TAGS,
  socketsMatch,
  type Face,
  type HorizontalFace,
  type TileDefinition,
  type TileSockets,
  type TilesetManifest
} from '../core/contract.ts'
import { hashSeed } from '../core/rng.ts'
import {
  WaveFunctionCollapseSolver,
  type LevelTagRule,
  type RegionTagRule,
  type WFCConstraintContext
} from '../core/wfc-solver.ts'
import { ConfigurationLayer } from './config-layer.ts'
import {
  CONFIG_TABLE,
  composeTransform,
  transformIdToEulerAndScale,
  unpackTransformId,
  type TransformId
} from './config-table.ts'
import {
  EMPTY_CONFIG_BYTE,
  OPEN_DETAIL_SOCKET,
  normalizeSubtypeSockets,
  transformDetailSockets,
  type ConfigSetManifest,
  type ConfigSubtypeDefinition
} from './configset.ts'
import { multiBlockToSynthesisPlacement, stampMultiBlocks, type MultiBlockPlacement } from './multiblock.ts'
import type { VolumeBounds, VolumeGrid } from './volume-grid.ts'

/** Default spot chunk dimensions `[16, 8, 16]` for large volumes / cities. */
export const DEFAULT_CHUNK_SIZE: Vec3 = [16, 8, 16]

/**
 * Extended region rule for detail WFC supporting optional bounding boxes, exterior facing directions
 * (e.g. `facing: ['pz']` for a street-facing storefront band), category filters, and custom predicates.
 */
export interface DetailRegionRule extends Partial<RegionTagRule> {
  /** Restrict the rule to spots whose exposed exterior faces include at least one of these directions. */
  readonly facing?: readonly HorizontalFace[]
  /** Restrict allowed subtypes to these `category` values. */
  readonly categories?: readonly string[]
  /** Optional custom predicate receiving `(spotX, spotY, spotZ, configByte)`. */
  readonly predicate?: (x: number, y: number, z: number, byte: number) => boolean
  /**
   * `'matching-only'` (default) applies the rule only to spots whose configuration actually offers at least
   * one matching subtype (e.g. a street-facing storefront rule affects walls without failing on corners/air).
   * `'strict'` fails the solve if a targeted spot has no matching subtype.
   */
  readonly filterMode?: 'matching-only' | 'strict'
}

/** Options controlling detail WFC solving and placement generation. */
export interface DetailSolveOptions {
  /** Deterministic seed (default `1`). */
  readonly seed?: number
  /** World-space origin `[x, y, z]` in metres (default `[0, 0, 0]`). */
  readonly origin?: Vec3
  /** Center XZ footprint around `origin` while keeping `y = 0` at `origin[1]` (default `true`). */
  readonly centerFootprint?: boolean
  /** Restrict subtypes tagged `'ground'` to `y === 0` unless `levels.max` is set (default `true`). */
  readonly enforceGroundTag?: boolean
  /** Additional y-level tag rules. */
  readonly levelRules?: readonly LevelTagRule[]
  /** Additional 3D box / street-facing / category region rules. */
  readonly regionRules?: readonly DetailRegionRule[]
  /** Whether to stamp `configSet.multiBlocks` before running detail WFC (default `true`). */
  readonly enableMultiBlocks?: boolean
  /** Optional global minimum spot spacing between any two multi-block placements (default `0`). */
  readonly multiBlockGlobalMinSpacing?: number
  /** Chunk size `[cx, cy, cz]` in spots for chunked solving and rendering (default `[16, 8, 16]`). */
  readonly chunkSize?: Vec3
  /** Maximum WFC backtrack steps per chunk/subgrid (default `128`). */
  readonly maxBacktracks?: number
  /** Maximum WFC restarts per chunk/subgrid (default `8`). */
  readonly maxRestarts?: number
  /** Whether to include per-instance `tint`, `wear`, `emission` metadata in emitted placements (default `true`). */
  readonly includeInstanceAttributes?: boolean
  /** Deterministic probability (`0..1`) that a windowed spot has interior emission lit (default `0.35`). */
  readonly litWindowRatio?: number
}

/** Execution telemetry for a full or incremental detail solve. */
export interface DetailSolveStats {
  /** Wall-clock duration in milliseconds. */
  readonly elapsedMs: number
  /** Total WFC collapse steps executed across solved regions/chunks. */
  readonly steps: number
  /** Total WFC backtracks executed. */
  readonly backtracks: number
  /** Total WFC restarts executed. */
  readonly restarts: number
  /** Number of spots pre-collapsed (1 candidate) without WFC search. */
  readonly preCollapsedSpots: number
  /** Number of spots solved by WFC search (`> 1` candidate). */
  readonly wfcSpots: number
  /** Number of chunks solved via WFC (vs skipped as purely pre-collapsed). */
  readonly activeChunks: number
  /** Number of multi-block features stamped. */
  readonly multiBlocksPlaced: number
  /** Local re-solve margin used (`0` for full solve, `>= 1` for incremental re-solve). */
  readonly localMarginUsed: number
}

/** One flattened subtype entry inside a {@link CompiledConfigSet}. */
export interface CompiledConfigSubtype {
  /** Global index `0..subtypes.length - 1`. */
  readonly globalIndex: number
  /** Canonical byte (`0..255`) this subtype belongs to. */
  readonly canonical: number
  /** Source definition. */
  readonly def: ConfigSubtypeDefinition
  /** Whether any of the 6 faces declares an explicit socket constraint. */
  readonly hasSockets: boolean
  /** Normalized 6-face sockets (unspecified faces use {@link OPEN_DETAIL_SOCKET}). */
  readonly sockets: TileSockets
  /** Positive sampling weight. */
  readonly weight: number
  /** Tag set for fast lookup. */
  readonly tagSet: ReadonlySet<string>
  /** Whether this subtype carries `'ground'`. */
  readonly isGround: boolean
}

/** Mapping from a `WaveFunctionCollapseSolver` prototype index back to subtype + transform semantics. */
interface DetailPrototypeMeta {
  readonly protoIndex: number
  readonly kind: 'air' | 'neutral' | 'subtype'
  readonly canonical: number
  readonly subtypeGlobalIndex: number
  readonly cosmeticTransform: TransformId
  readonly isWorldOriented: boolean
  readonly worldTransform: TransformId
}

/**
 * Precompiled {@link ConfigSetManifest} ready for fast repeated full and incremental detail WFC solves
 * via {@link WaveFunctionCollapseSolver}.
 */
export interface CompiledConfigSet {
  /** Source manifest. */
  readonly manifest: ConfigSetManifest
  /** Flat list of all subtypes across all declared canonical configurations. */
  readonly subtypes: readonly CompiledConfigSubtype[]
  /** Map from `canonical` byte (`0..255`) to its subtype global indices. */
  readonly subtypesByCanonical: ReadonlyMap<number, readonly number[]>
  /** Default/fallback subtype global index per canonical byte (`-1` if absent). */
  readonly defaultSubtypeByCanonical: Int16Array
  /** Compact `CompiledTileset` passed into {@link WaveFunctionCollapseSolver}. */
  readonly wfcTileset: CompiledTileset
  /** Prototype metadata indexed by `protoIndex` (`0..wfcTileset.protoCount - 1`). */
  readonly protoMeta: readonly DetailPrototypeMeta[]
  /** Prototype index representing empty `0x00` air spots (`0`). */
  readonly airProtoIndex: number
  /** Prototype index representing unconstrained single-candidate / reserved spots (`1`). */
  readonly neutralProtoIndex: number
  /**
   * Precomputed candidate bitmask per 8-bit spot byte (`byte -> Uint32Array(wordCount)`).
   * Single-candidate non-socketed bytes map directly to `[neutralProtoIndex]`.
   */
  readonly byteMasks: readonly Uint32Array[]
  /** Whether a byte maps to the neutral/air fast-path (no WFC choice and no restrictive sockets). */
  readonly byteIsTrivial: Uint8Array
  /** Reusable `WaveFunctionCollapseSolver` bound to {@link wfcTileset}. */
  readonly solver: WaveFunctionCollapseSolver
}

/** Concrete collapsed detail state across all dual spots of a volume. */
export interface DetailSolution {
  /** Spot grid dimensions `[sx, sy, sz]`. */
  readonly spotDims: Vec3
  /** Configuration byte per spot (`Uint8Array`, length `sx * sy * sz`). */
  readonly spotBytes: Uint8Array
  /**
   * Selected subtype global index into `compiled.subtypes` per spot (`Int16Array`, length `sx * sy * sz`).
   * `-1` for empty (`0x00`), interior (`mesh === null`), or multi-block-reserved spots.
   */
  readonly subtypeIndices: Int16Array
  /** Selected final world D4 transform ID (`0..7`) per spot (`Uint8Array`, length `sx * sy * sz`). */
  readonly transformIds: Uint8Array
  /** Multi-block reservation mask (`1 = reserved`, `0 = normal spot`). */
  readonly reservedSpots: Uint8Array
  /** Stamped multi-block placements. */
  readonly multiBlockPlacements: readonly MultiBlockPlacement[]
  /** Solve outcome. */
  readonly status: SynthesisStatus
  /** Solve timing and counters. */
  readonly stats: DetailSolveStats
}

/** One spatial chunk of placements in a chunked volume (`16×8×16` spots by default). */
export interface VolumeChunk {
  /** Chunk coordinates `[cx, cy, cz]`. */
  readonly coords: Vec3
  /** Stable string key `"cx,cy,cz"`. */
  readonly key: string
  /** Inclusive spot bounds `[min, max]` owned by this chunk. */
  readonly spotBounds: VolumeBounds
  /** Placements belonging to this chunk (spots whose coordinates fall in `spotBounds`, plus multi-blocks anchored here). */
  readonly placements: readonly SynthesisPlacement[]
}

/** Check whether a spot byte has an exposed exterior facing horizontal direction `face`. */
export function spotByteFacesDirection(byte: number, face: HorizontalFace): boolean {
  const b = byte & 0xff
  if (b === 0 || b === 0xff) return false
  // Bottom/top masks for each side of the 2×2×2 corner cube:
  // x=0: bits 0,2,4,6 (0x55), x=1: bits 1,3,5,7 (0xAA)
  // z=0: bits 0,1,4,5 (0x33), z=1: bits 2,3,6,7 (0xCC)
  switch (face) {
    case 'px': {
      // Interior on x=0 side (0x55) with empty opening on x=1 side (0xAA)
      const left = b & 0x55
      const right = (b >>> 1) & 0x55
      return (left & ~right) !== 0
    }
    case 'nx': {
      const left = b & 0x55
      const right = (b >>> 1) & 0x55
      return (right & ~left) !== 0
    }
    case 'pz': {
      const back = b & 0x33
      const front = (b >>> 2) & 0x33
      return (back & ~front) !== 0
    }
    case 'nz': {
      const back = b & 0x33
      const front = (b >>> 2) & 0x33
      return (front & ~back) !== 0
    }
  }
}

/** Symmetric detail socket compatibility between prototype `p` (face `face`) and `q` (opposite face). */
function detailSocketsMatch(face: Face, pIsAir: boolean, sA: string, qIsAir: boolean, sB: string): boolean {
  if (pIsAir && qIsAir) return true
  if (pIsAir) return sB === OPEN_DETAIL_SOCKET || sB === EMPTY_SOCKET
  if (qIsAir) return sA === OPEN_DETAIL_SOCKET || sA === EMPTY_SOCKET
  if (sA === OPEN_DETAIL_SOCKET && sB === OPEN_DETAIL_SOCKET) return true
  if (sA === OPEN_DETAIL_SOCKET || sB === OPEN_DETAIL_SOCKET) return false
  return socketsMatch(face, sA, sB)
}

const ALL_OPEN_SOCKETS: TileSockets = {
  px: OPEN_DETAIL_SOCKET,
  nx: OPEN_DETAIL_SOCKET,
  pz: OPEN_DETAIL_SOCKET,
  nz: OPEN_DETAIL_SOCKET,
  py: OPEN_DETAIL_SOCKET,
  ny: OPEN_DETAIL_SOCKET
}

const ALL_AIR_SOCKETS: TileSockets = {
  px: EMPTY_SOCKET,
  nx: EMPTY_SOCKET,
  pz: EMPTY_SOCKET,
  nz: EMPTY_SOCKET,
  py: EMPTY_SOCKET,
  ny: EMPTY_SOCKET
}

const compiledCache = new WeakMap<ConfigSetManifest, CompiledConfigSet>()

/**
 * Compile a {@link ConfigSetManifest} into a compact {@link CompiledConfigSet} (cached per manifest object)
 * that drives ticket 42's {@link WaveFunctionCollapseSolver}.
 */
export function compileConfigSet(manifest: ConfigSetManifest): CompiledConfigSet {
  const cached = compiledCache.get(manifest)
  if (cached) return cached

  const subtypes: CompiledConfigSubtype[] = []
  const subtypesByCanonical = new Map<number, number[]>()
  const defaultSubtypeByCanonical = new Int16Array(256).fill(-1)

  for (const cfg of manifest.configurations) {
    const list: number[] = []
    for (const sub of cfg.subtypes) {
      const globalIndex = subtypes.length
      const hasSockets =
        sub.sockets !== undefined && FACES.some((f) => sub.sockets?.[f] !== undefined && sub.sockets[f] !== '')
      const tags = sub.tags ?? []
      const compiledSub: CompiledConfigSubtype = {
        globalIndex,
        canonical: cfg.canonical,
        def: sub,
        hasSockets,
        sockets: normalizeSubtypeSockets(sub.sockets),
        weight: sub.weight !== undefined && sub.weight > 0 ? sub.weight : 1,
        tagSet: new Set(tags),
        isGround: tags.includes(RESERVED_TAGS.ground)
      }
      subtypes.push(compiledSub)
      list.push(globalIndex)
      if (defaultSubtypeByCanonical[cfg.canonical] < 0 || sub.category === 'base') {
        if (defaultSubtypeByCanonical[cfg.canonical] < 0) {
          defaultSubtypeByCanonical[cfg.canonical] = globalIndex
        }
      }
    }
    subtypesByCanonical.set(cfg.canonical, list)
  }

  // Build compact prototype list for WaveFunctionCollapseSolver:
  // 0 = __air__, 1 = __neutral__, followed only by subtypes that participate in choices or carry sockets.
  const prototypes: ExpandedPrototype[] = []
  const protoMeta: DetailPrototypeMeta[] = []
  const tileDefs: TileDefinition[] = []
  const protoLookup = new Map<string, number>()

  const addProto = (
    tileId: string,
    weight: number,
    sockets: TileSockets,
    tags: readonly string[],
    isAir: boolean,
    isGround: boolean,
    meta: Omit<DetailPrototypeMeta, 'protoIndex'>
  ): number => {
    const index = prototypes.length
    tileDefs.push({
      id: tileId,
      mesh: isAir ? null : tileId,
      weight,
      rotations: [0],
      sockets,
      tags
    })
    prototypes.push({
      index,
      tileIndex: index,
      tileId,
      rotation: 0,
      weight,
      sockets,
      tags,
      // Levels and ground tag are applied in global Y coordinates by our domain-builder constraint
      // so chunked and incremental subgrids work at arbitrary Y offsets.
      levels: undefined,
      isAir,
      isGround
    })
    protoMeta.push({ protoIndex: index, ...meta })
    protoLookup.set(`${tileId}#0`, index)
    return index
  }

  const airProtoIndex = addProto('__detail_air__', 1, ALL_AIR_SOCKETS, ['air'], true, false, {
    kind: 'air',
    canonical: EMPTY_CONFIG_BYTE,
    subtypeGlobalIndex: -1,
    cosmeticTransform: 0,
    isWorldOriented: false,
    worldTransform: 0
  })

  const neutralProtoIndex = addProto('__detail_neutral__', 1, ALL_OPEN_SOCKETS, [], false, false, {
    kind: 'neutral',
    canonical: -1,
    subtypeGlobalIndex: -1,
    cosmeticTransform: 0,
    isWorldOriented: false,
    worldTransform: 0
  })

  // Track which bytes need non-trivial WFC prototypes vs fast-path neutral/air.
  const byteProtoLists: number[][] = Array.from({ length: 256 }, () => [])
  const byteIsTrivial = new Uint8Array(256)

  // First determine which canonical classes need dedicated WFC prototypes.
  const canonicalNeedsWfc = new Uint8Array(256)
  for (const [canonical, subIndices] of subtypesByCanonical) {
    if (canonical === EMPTY_CONFIG_BYTE) continue
    if (subIndices.length === 0) continue
    const entry = CONFIG_TABLE[canonical]
    const symCount = popcount8(entry.canonicalSymmetryMask)
    const anySocket = subIndices.some((i) => subtypes[i].hasSockets)
    const anyCosmeticChoice =
      symCount > 1 &&
      subIndices.some((i) => subtypes[i].def.allowCosmeticTransforms !== false && subtypes[i].def.mesh !== null)
    if (subIndices.length > 1 || anySocket || anyCosmeticChoice) {
      canonicalNeedsWfc[canonical] = 1
    }
  }

  // Create prototypes per (subtype, transform) for canonical classes needing WFC.
  // For non-socketed subtypes: one proto per allowed cosmetic transform c (or just c=0 if allowCosmeticTransforms===false).
  // For socketed subtypes: one proto per distinct world TransformId h in 0..7 reachable by any byte in canonical's orbit.
  const nonSocketProtosBySub = new Map<number, number[]>()
  const socketProtoBySubAndWorldT = new Map<string, number>()

  for (const [canonical, subIndices] of subtypesByCanonical) {
    if (!canonicalNeedsWfc[canonical]) continue
    const entry = CONFIG_TABLE[canonical]
    const symMask = entry.canonicalSymmetryMask

    for (const subIdx of subIndices) {
      const sub = subtypes[subIdx]
      const allowCosmetic = sub.def.allowCosmeticTransforms !== false
      const tags = sub.def.tags ?? []

      if (!sub.hasSockets) {
        const list: number[] = []
        if (allowCosmetic) {
          for (let c = 0; c < 8; c++) {
            if ((symMask & (1 << c)) === 0) continue
            const p = addProto(`${sub.def.id}__c${c}`, sub.weight, ALL_OPEN_SOCKETS, tags, false, sub.isGround, {
              kind: 'subtype',
              canonical,
              subtypeGlobalIndex: subIdx,
              cosmeticTransform: c as TransformId,
              isWorldOriented: false,
              worldTransform: 0
            })
            list.push(p)
          }
        } else {
          const p = addProto(`${sub.def.id}__c0`, sub.weight, ALL_OPEN_SOCKETS, tags, false, sub.isGround, {
            kind: 'subtype',
            canonical,
            subtypeGlobalIndex: subIdx,
            cosmeticTransform: 0,
            isWorldOriented: false,
            worldTransform: 0
          })
          list.push(p)
        }
        nonSocketProtosBySub.set(subIdx, list)
      } else {
        // Emit prototypes for every reachable world TransformId h for bytes in this canonical orbit.
        const reachableWorldT = new Set<TransformId>()
        for (let b = 0; b < 256; b++) {
          const be = CONFIG_TABLE[b]
          if (be.canonical !== canonical) continue
          if (allowCosmetic) {
            for (let c = 0; c < 8; c++) {
              if ((symMask & (1 << c)) === 0) continue
              reachableWorldT.add(composeTransform(be.transformId, c as TransformId))
            }
          } else {
            reachableWorldT.add(be.transformId)
          }
        }
        for (const worldT of reachableWorldT) {
          const { k, mirror } = unpackTransformId(worldT)
          const tSockets = transformDetailSockets(sub.sockets, k, mirror)
          const p = addProto(`${sub.def.id}__t${worldT}`, sub.weight, tSockets, tags, false, sub.isGround, {
            kind: 'subtype',
            canonical,
            subtypeGlobalIndex: subIdx,
            cosmeticTransform: 0,
            isWorldOriented: true,
            worldTransform: worldT
          })
          socketProtoBySubAndWorldT.set(`${subIdx}:${worldT}`, p)
        }
      }
    }
  }

  // Map every byte 0..255 to its candidate prototype indices.
  for (let byte = 0; byte < 256; byte++) {
    if (byte === EMPTY_CONFIG_BYTE) {
      byteProtoLists[byte] = [airProtoIndex]
      byteIsTrivial[byte] = 1
      continue
    }
    const entry = CONFIG_TABLE[byte]
    const subIndices = subtypesByCanonical.get(entry.canonical)
    if (!subIndices || subIndices.length === 0 || !canonicalNeedsWfc[entry.canonical]) {
      byteProtoLists[byte] = [neutralProtoIndex]
      byteIsTrivial[byte] = 1
      continue
    }
    const symMask = entry.canonicalSymmetryMask
    const list: number[] = []
    for (const subIdx of subIndices) {
      const sub = subtypes[subIdx]
      if (!sub.hasSockets) {
        const ps = nonSocketProtosBySub.get(subIdx)
        if (ps) {
          for (let i = 0; i < ps.length; i++) list.push(ps[i])
        }
      } else {
        const allowCosmetic = sub.def.allowCosmeticTransforms !== false
        const added = new Set<number>()
        if (allowCosmetic) {
          for (let c = 0; c < 8; c++) {
            if ((symMask & (1 << c)) === 0) continue
            const worldT = composeTransform(entry.transformId, c as TransformId)
            const p = socketProtoBySubAndWorldT.get(`${subIdx}:${worldT}`)
            if (p !== undefined && !added.has(p)) {
              added.add(p)
              list.push(p)
            }
          }
        } else {
          const p = socketProtoBySubAndWorldT.get(`${subIdx}:${entry.transformId}`)
          if (p !== undefined) list.push(p)
        }
      }
    }
    if (list.length === 0) {
      byteProtoLists[byte] = [neutralProtoIndex]
      byteIsTrivial[byte] = 1
    } else {
      byteProtoLists[byte] = list
      byteIsTrivial[byte] = 0
    }
  }

  // Build CompiledTileset bitset tables for WaveFunctionCollapseSolver.
  const protoCount = prototypes.length
  const wordCount = Math.max(1, Math.ceil(protoCount / 32))
  const compatBits = new Uint32Array(6 * protoCount * wordCount)
  const weights = new Float64Array(protoCount)
  const weightLogWeights = new Float64Array(protoCount)
  const fullMask = new Uint32Array(wordCount)
  const airMask = new Uint32Array(wordCount)
  const tagMasks = new Map<string, Uint32Array>()
  const tileMasks = new Map<string, Uint32Array>()

  for (let p = 0; p < protoCount; p++) {
    const proto = prototypes[p]
    weights[p] = proto.weight
    weightLogWeights[p] = proto.weight * Math.log(proto.weight)
    const w = p >>> 5
    const bit = 1 << (p & 31)
    fullMask[w] |= bit
    if (proto.isAir) airMask[w] |= bit

    const tm = new Uint32Array(wordCount)
    tm[w] = bit
    tileMasks.set(proto.tileId, tm)

    for (let ti = 0; ti < proto.tags.length; ti++) {
      const tag = proto.tags[ti]
      let mask = tagMasks.get(tag)
      if (!mask) {
        mask = new Uint32Array(wordCount)
        tagMasks.set(tag, mask)
      }
      mask[w] |= bit
    }
  }

  for (let faceIdx = 0; faceIdx < 6; faceIdx++) {
    const face = FACES[faceIdx]
    const opp = OPPOSITE_FACE[face]
    const faceOffset = faceIdx * protoCount * wordCount
    for (let p = 0; p < protoCount; p++) {
      const pp = prototypes[p]
      const sA = pp.sockets[face]
      const dst = faceOffset + p * wordCount
      for (let q = 0; q < protoCount; q++) {
        const qq = prototypes[q]
        if (detailSocketsMatch(face, pp.isAir, sA, qq.isAir, qq.sockets[opp])) {
          compatBits[dst + (q >>> 5)] |= 1 << (q & 31)
        }
      }
    }
  }

  const wfcManifest: TilesetManifest = {
    name: `${manifest.name ?? 'configset'}-detail`,
    version: manifest.version ?? 1,
    cellSize: manifest.cellSize,
    tiles: tileDefs
  }

  const wfcTileset: CompiledTileset = {
    manifest: wfcManifest,
    prototypes,
    protoCount,
    wordCount,
    compatBits,
    weights,
    weightLogWeights,
    fullMask,
    airMask,
    tagMasks,
    tileMasks,
    protoIndex(tileId: string, rotation): number {
      return protoLookup.get(`${tileId}#${rotation}`) ?? -1
    }
  }

  const byteMasks: Uint32Array[] = new Array(256)
  for (let byte = 0; byte < 256; byte++) {
    const mask = new Uint32Array(wordCount)
    const list = byteProtoLists[byte]
    for (let i = 0; i < list.length; i++) {
      const p = list[i]
      mask[p >>> 5] |= 1 << (p & 31)
    }
    byteMasks[byte] = mask
  }

  const solver = new WaveFunctionCollapseSolver(wfcTileset, {
    boundary: {},
    enforceGroundTag: false,
    requireSolidGround: false,
    periodic: [false, false, false]
  })

  const compiled: CompiledConfigSet = {
    manifest,
    subtypes,
    subtypesByCanonical,
    defaultSubtypeByCanonical,
    wfcTileset,
    protoMeta,
    airProtoIndex,
    neutralProtoIndex,
    byteMasks,
    byteIsTrivial,
    solver
  }
  compiledCache.set(manifest, compiled)
  return compiled
}

function popcount8(v: number): number {
  let x = v & 0xff
  let c = 0
  while (x !== 0) {
    x &= x - 1
    c++
  }
  return c
}

function popcount32(x: number): number {
  x = x - ((x >>> 1) & 0x55555555)
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

function firstBitIndex(mask: Uint32Array): number {
  for (let w = 0; w < mask.length; w++) {
    const word = mask[w]
    if (word !== 0) return (w << 5) + (31 - Math.clz32(word & -word))
  }
  return -1
}

function countBits(mask: Uint32Array): number {
  let total = 0
  for (let w = 0; w < mask.length; w++) total += popcount32(mask[w])
  return total
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
}

/** Precompute a mask of prototypes matching a tag/category rule. */
function buildRuleFilterMask(
  compiled: CompiledConfigSet,
  rule: {
    readonly requireTags?: readonly string[]
    readonly requireAnyTag?: readonly string[]
    readonly forbidTags?: readonly string[]
    readonly categories?: readonly string[]
  }
): Uint32Array {
  const W = compiled.wfcTileset.wordCount
  const P = compiled.wfcTileset.protoCount
  const mask = new Uint32Array(W)
  const catSet = rule.categories && rule.categories.length > 0 ? new Set(rule.categories) : null

  for (let p = 0; p < P; p++) {
    const meta = compiled.protoMeta[p]
    if (meta.kind !== 'subtype') continue
    const sub = compiled.subtypes[meta.subtypeGlobalIndex]
    if (catSet && !catSet.has(sub.def.category)) continue
    if (rule.requireTags) {
      let ok = true
      for (let i = 0; i < rule.requireTags.length; i++) {
        if (!sub.tagSet.has(rule.requireTags[i])) {
          ok = false
          break
        }
      }
      if (!ok) continue
    }
    if (rule.requireAnyTag && rule.requireAnyTag.length > 0) {
      let any = false
      for (let i = 0; i < rule.requireAnyTag.length; i++) {
        if (sub.tagSet.has(rule.requireAnyTag[i])) {
          any = true
          break
        }
      }
      if (!any) continue
    }
    if (rule.forbidTags) {
      let bad = false
      for (let i = 0; i < rule.forbidTags.length; i++) {
        if (sub.tagSet.has(rule.forbidTags[i])) {
          bad = true
          break
        }
      }
      if (bad) continue
    }
    mask[p >>> 5] |= 1 << (p & 31)
  }
  return mask
}

/** Precompute allowed prototype mask for a given global Y level (`levels` + `enforceGroundTag`). */
function buildGlobalYMask(compiled: CompiledConfigSet, globalY: number, enforceGroundTag: boolean): Uint32Array {
  const W = compiled.wfcTileset.wordCount
  const P = compiled.wfcTileset.protoCount
  const mask = new Uint32Array(W)
  for (let p = 0; p < P; p++) {
    const meta = compiled.protoMeta[p]
    if (meta.kind !== 'subtype') {
      mask[p >>> 5] |= 1 << (p & 31)
      continue
    }
    const sub = compiled.subtypes[meta.subtypeGlobalIndex]
    const levels = sub.def.levels
    if (levels) {
      if (levels.min !== undefined && globalY < levels.min) continue
      if (levels.max !== undefined && globalY > levels.max) continue
    }
    if (enforceGroundTag && sub.isGround && levels?.max === undefined && globalY > 0) continue
    mask[p >>> 5] |= 1 << (p & 31)
  }
  return mask
}

/** Find the prototype index matching an existing solved spot `(byte, subtypeIdx, transformId)` for pinning neighbors. */
function findPrototypeForSolvedSpot(
  compiled: CompiledConfigSet,
  byte: number,
  subtypeIdx: number,
  transformId: TransformId,
  isReserved: boolean
): number {
  if (isReserved) return compiled.neutralProtoIndex
  if (byte === EMPTY_CONFIG_BYTE) return compiled.airProtoIndex
  if (compiled.byteIsTrivial[byte] === 1 || subtypeIdx < 0) return compiled.neutralProtoIndex

  const mask = compiled.byteMasks[byte]
  const entry = CONFIG_TABLE[byte]
  for (let w = 0; w < mask.length; w++) {
    let v = mask[w]
    const base = w << 5
    while (v !== 0) {
      const lsb = v & -v
      const bit = 31 - Math.clz32(lsb)
      v ^= lsb
      const p = base + bit
      const meta = compiled.protoMeta[p]
      if (meta.kind !== 'subtype' || meta.subtypeGlobalIndex !== subtypeIdx) continue
      const resolvedT = meta.isWorldOriented
        ? meta.worldTransform
        : composeTransform(entry.transformId, meta.cosmeticTransform)
      if (resolvedT === transformId) return p
    }
  }
  // Fallback to first matching subtype if transform didn't match (e.g. symmetric fallback).
  for (let w = 0; w < mask.length; w++) {
    let v = mask[w]
    const base = w << 5
    while (v !== 0) {
      const lsb = v & -v
      const bit = 31 - Math.clz32(lsb)
      v ^= lsb
      const p = base + bit
      const meta = compiled.protoMeta[p]
      if (meta.kind === 'subtype' && meta.subtypeGlobalIndex === subtypeIdx) return p
    }
  }
  return compiled.neutralProtoIndex
}

/** Resolve a collapsed prototype index at spot `byte` into `(subtypeGlobalIndex, worldTransformId)`. */
function resolvePrototypeToSpot(
  compiled: CompiledConfigSet,
  byte: number,
  protoIdx: number,
  isReserved: boolean
): { readonly subtypeIdx: number; readonly transformId: TransformId } {
  if (isReserved || byte === EMPTY_CONFIG_BYTE) {
    return { subtypeIdx: -1, transformId: 0 }
  }
  const entry = CONFIG_TABLE[byte]
  const meta = compiled.protoMeta[protoIdx]
  if (!meta || meta.kind !== 'subtype') {
    const defIdx = compiled.defaultSubtypeByCanonical[entry.canonical]
    if (defIdx < 0 || compiled.subtypes[defIdx].def.mesh === null) {
      return { subtypeIdx: -1, transformId: entry.transformId }
    }
    return { subtypeIdx: defIdx, transformId: entry.transformId }
  }
  const sub = compiled.subtypes[meta.subtypeGlobalIndex]
  const transformId = meta.isWorldOriented
    ? meta.worldTransform
    : composeTransform(entry.transformId, meta.cosmeticTransform)
  if (sub.def.mesh === null) {
    return { subtypeIdx: -1, transformId }
  }
  return { subtypeIdx: meta.subtypeGlobalIndex, transformId }
}

interface PreparedRule {
  readonly mask: Uint32Array
  readonly minX: number
  readonly minY: number
  readonly minZ: number
  readonly maxX: number
  readonly maxY: number
  readonly maxZ: number
  readonly facing?: readonly HorizontalFace[]
  readonly predicate?: (x: number, y: number, z: number, byte: number) => boolean
  readonly strict: boolean
}

function prepareRules(compiled: CompiledConfigSet, spotDims: Vec3, options: DetailSolveOptions): PreparedRule[] {
  const [sx, sy, sz] = spotDims
  const out: PreparedRule[] = []

  if (options.levelRules) {
    for (const rule of options.levelRules) {
      out.push({
        mask: buildRuleFilterMask(compiled, rule),
        minX: 0,
        minY: Math.max(0, rule.minY ?? 0),
        minZ: 0,
        maxX: sx - 1,
        maxY: Math.min(sy - 1, rule.maxY ?? sy - 1),
        maxZ: sz - 1,
        strict: false
      })
    }
  }

  if (options.regionRules) {
    for (const rule of options.regionRules) {
      out.push({
        mask: buildRuleFilterMask(compiled, rule),
        minX: rule.min ? Math.max(0, Math.floor(rule.min[0])) : 0,
        minY: rule.min ? Math.max(0, Math.floor(rule.min[1])) : 0,
        minZ: rule.min ? Math.max(0, Math.floor(rule.min[2])) : 0,
        maxX: rule.max ? Math.min(sx - 1, Math.floor(rule.max[0])) : sx - 1,
        maxY: rule.max ? Math.min(sy - 1, Math.floor(rule.max[1])) : sy - 1,
        maxZ: rule.max ? Math.min(sz - 1, Math.floor(rule.max[2])) : sz - 1,
        facing: rule.facing,
        predicate: rule.predicate,
        strict: rule.filterMode === 'strict'
      })
    }
  }

  return out
}

interface SubgridSolveOutcome {
  readonly status: SynthesisStatus
  readonly steps: number
  readonly backtracks: number
  readonly restarts: number
  readonly preCollapsedSpots: number
  readonly wfcSpots: number
}

/**
 * Solve detail WFC over `solveBounds` (inclusive) with an optional 1-spot pinned neighbor halo.
 * Reads bytes from `spotBytes` and `reservedSpots`, reads pinned neighbors from `subtypeIndices`/`transformIds`,
 * and writes solved spots inside `solveBounds` back into `subtypeIndices`/`transformIds`.
 */
function solveDetailRegion(
  compiled: CompiledConfigSet,
  spotDims: Vec3,
  spotBytes: Uint8Array,
  reservedSpots: Uint8Array,
  subtypeIndices: Int16Array,
  transformIds: Uint8Array,
  solvedMask: Uint8Array,
  solveBounds: VolumeBounds,
  yMasks: readonly Uint32Array[],
  preparedRules: readonly PreparedRule[],
  seed: number,
  maxBacktracks: number,
  maxRestarts: number,
  pinSolvedHalo: boolean
): SubgridSolveOutcome {
  const [sx, sy, sz] = spotDims
  const W = compiled.wfcTileset.wordCount

  const sMinX = Math.max(0, solveBounds.min[0])
  const sMinY = Math.max(0, solveBounds.min[1])
  const sMinZ = Math.max(0, solveBounds.min[2])
  const sMaxX = Math.min(sx - 1, solveBounds.max[0])
  const sMaxY = Math.min(sy - 1, solveBounds.max[1])
  const sMaxZ = Math.min(sz - 1, solveBounds.max[2])

  if (sMinX > sMaxX || sMinY > sMaxY || sMinZ > sMaxZ) {
    return { status: 'solved', steps: 0, backtracks: 0, restarts: 0, preCollapsedSpots: 0, wfcSpots: 0 }
  }

  const hMinX = pinSolvedHalo ? Math.max(0, sMinX - 1) : sMinX
  const hMinY = pinSolvedHalo ? Math.max(0, sMinY - 1) : sMinY
  const hMinZ = pinSolvedHalo ? Math.max(0, sMinZ - 1) : sMinZ
  const hMaxX = pinSolvedHalo ? Math.min(sx - 1, sMaxX + 1) : sMaxX
  const hMaxY = pinSolvedHalo ? Math.min(sy - 1, sMaxY + 1) : sMaxY
  const hMaxZ = pinSolvedHalo ? Math.min(sz - 1, sMaxZ + 1) : sMaxZ

  const lxSize = hMaxX - hMinX + 1
  const lySize = hMaxY - hMinY + 1
  const lzSize = hMaxZ - hMinZ + 1
  const subCellCount = lxSize * lySize * lzSize

  // Build candidate masks for every cell in the halo subgrid first so we can:
  // 1) detect all-pre-collapsed chunks and skip WaveFunctionCollapseSolver completely,
  // 2) pass a zero-allocation domain-builder constraint into WaveFunctionCollapseSolver.
  const cellMasks = new Uint32Array(subCellCount * W)
  const cellSingleProto = new Int32Array(subCellCount).fill(-1)
  const scratch = new Uint32Array(W)
  let choiceCount = 0
  let preCollapsedCount = 0

  for (let ly = 0; ly < lySize; ly++) {
    const gy = hMinY + ly
    const yMask = yMasks[gy]
    for (let lz = 0; lz < lzSize; lz++) {
      const gz = hMinZ + lz
      const rowBase = sx * (gz + sz * gy)
      for (let lx = 0; lx < lxSize; lx++) {
        const gx = hMinX + lx
        const gIdx = gx + rowBase
        const lIdx = lx + lxSize * (lz + lzSize * ly)
        const off = lIdx * W
        const byte = spotBytes[gIdx]
        const isRes = reservedSpots[gIdx] !== 0
        const isHalo = gx < sMinX || gx > sMaxX || gy < sMinY || gy > sMaxY || gz < sMinZ || gz > sMaxZ

        if (isHalo) {
          if (solvedMask[gIdx] !== 0) {
            const p = findPrototypeForSolvedSpot(
              compiled,
              byte,
              subtypeIndices[gIdx],
              transformIds[gIdx] as TransformId,
              isRes
            )
            cellSingleProto[lIdx] = p
            cellMasks[off + (p >>> 5)] = 1 << (p & 31)
          } else {
            // Unsolved outer neighbor (e.g. future chunk): leave unconstrained by neutral/byte mask.
            if (isRes) {
              const p = compiled.neutralProtoIndex
              cellSingleProto[lIdx] = p
              cellMasks[off + (p >>> 5)] = 1 << (p & 31)
            } else {
              const bm = compiled.byteMasks[byte]
              for (let w = 0; w < W; w++) cellMasks[off + w] = bm[w] & yMask[w]
              const c = countBits(cellMasks.subarray(off, off + W))
              if (c === 1) cellSingleProto[lIdx] = firstBitIndex(cellMasks.subarray(off, off + W))
              else if (c === 0) {
                for (let w = 0; w < W; w++) cellMasks[off + w] = bm[w]
              }
            }
          }
          continue
        }

        if (isRes) {
          const p = compiled.neutralProtoIndex
          cellSingleProto[lIdx] = p
          cellMasks[off + (p >>> 5)] = 1 << (p & 31)
          preCollapsedCount++
          continue
        }

        if (byte === EMPTY_CONFIG_BYTE) {
          const p = compiled.airProtoIndex
          cellSingleProto[lIdx] = p
          cellMasks[off + (p >>> 5)] = 1 << (p & 31)
          preCollapsedCount++
          continue
        }

        if (compiled.byteIsTrivial[byte] === 1) {
          const p = compiled.neutralProtoIndex
          cellSingleProto[lIdx] = p
          cellMasks[off + (p >>> 5)] = 1 << (p & 31)
          preCollapsedCount++
          continue
        }

        const bm = compiled.byteMasks[byte]
        let any = 0
        for (let w = 0; w < W; w++) {
          const m = bm[w] & yMask[w]
          cellMasks[off + w] = m
          any |= m
        }

        // Apply active level/region rules.
        for (let ri = 0; ri < preparedRules.length && any !== 0; ri++) {
          const rule = preparedRules[ri]
          if (
            gx < rule.minX ||
            gx > rule.maxX ||
            gy < rule.minY ||
            gy > rule.maxY ||
            gz < rule.minZ ||
            gz > rule.maxZ
          ) {
            continue
          }
          if (rule.facing && !rule.facing.some((f) => spotByteFacesDirection(byte, f))) continue
          if (rule.predicate && !rule.predicate(gx, gy, gz, byte)) continue

          let nextAny = 0
          for (let w = 0; w < W; w++) {
            const m = cellMasks[off + w] & rule.mask[w]
            scratch[w] = m
            nextAny |= m
          }
          if (nextAny !== 0) {
            for (let w = 0; w < W; w++) cellMasks[off + w] = scratch[w]
            any = nextAny
          } else if (rule.strict) {
            return {
              status: 'contradiction',
              steps: 0,
              backtracks: 0,
              restarts: 0,
              preCollapsedSpots: preCollapsedCount,
              wfcSpots: choiceCount
            }
          }
        }

        if (any === 0) {
          return {
            status: 'contradiction',
            steps: 0,
            backtracks: 0,
            restarts: 0,
            preCollapsedSpots: preCollapsedCount,
            wfcSpots: choiceCount
          }
        }

        const slice = cellMasks.subarray(off, off + W)
        const c = countBits(slice)
        if (c === 1) {
          cellSingleProto[lIdx] = firstBitIndex(slice)
          preCollapsedCount++
        } else {
          choiceCount++
        }
      }
    }
  }

  // Fast path: every interior spot is already pre-collapsed (0 WFC choices needed!).
  if (choiceCount === 0) {
    for (let gy = sMinY; gy <= sMaxY; gy++) {
      const ly = gy - hMinY
      for (let gz = sMinZ; gz <= sMaxZ; gz++) {
        const lz = gz - hMinZ
        const gRow = sx * (gz + sz * gy)
        const lRow = lxSize * (lz + lzSize * ly)
        for (let gx = sMinX; gx <= sMaxX; gx++) {
          const gIdx = gx + gRow
          const lIdx = gx - hMinX + lRow
          const p = cellSingleProto[lIdx]
          const resolved = resolvePrototypeToSpot(compiled, spotBytes[gIdx], p, reservedSpots[gIdx] !== 0)
          subtypeIndices[gIdx] = resolved.subtypeIdx
          transformIds[gIdx] = resolved.transformId
          solvedMask[gIdx] = 1
        }
      }
    }
    return {
      status: 'solved',
      steps: 0,
      backtracks: 0,
      restarts: 0,
      preCollapsedSpots: preCollapsedCount,
      wfcSpots: 0
    }
  }

  // Domain-builder adapter constraint feeding ticket 42's WaveFunctionCollapseSolver.
  const domainAdapter: SynthesisConstraint<WFCConstraintContext> = {
    name: 'volume-detail-domain-builder',
    apply(ctx: WFCConstraintContext): boolean {
      const tempMask = new Uint32Array(W)
      for (let ly = 0; ly < lySize; ly++) {
        for (let lz = 0; lz < lzSize; lz++) {
          for (let lx = 0; lx < lxSize; lx++) {
            const lIdx = lx + lxSize * (lz + lzSize * ly)
            const single = cellSingleProto[lIdx]
            if (single >= 0) {
              const proto = compiled.wfcTileset.prototypes[single]
              if (!ctx.pinCell(lx, ly, lz, proto.tileId, 0)) return false
            } else {
              const off = lIdx * W
              for (let w = 0; w < W; w++) tempMask[w] = cellMasks[off + w]
              if (!ctx.restrictCellMask(lx, ly, lz, tempMask)) return false
            }
          }
        }
      }
      return true
    }
  }

  const res = compiled.solver.solve({
    seed,
    size: [lxSize, lySize, lzSize],
    recovery: 'hybrid',
    maxBacktracks,
    maxRestarts,
    boundary: {},
    enforceGroundTag: false,
    requireSolidGround: false,
    periodic: [false, false, false],
    fixedCells: [],
    levelRules: [],
    regionRules: [],
    footprint: undefined,
    includeAirPlacements: false,
    customConstraints: [domainAdapter]
  })

  if (res.status !== 'solved') {
    return {
      status: res.status,
      steps: res.stats.steps,
      backtracks: res.stats.backtracks,
      restarts: res.stats.restarts,
      preCollapsedSpots: preCollapsedCount,
      wfcSpots: choiceCount
    }
  }

  // Write collapsed interior spots back into the solution buffers.
  const grid = res.payload
  for (let gy = sMinY; gy <= sMaxY; gy++) {
    const ly = gy - hMinY
    for (let gz = sMinZ; gz <= sMaxZ; gz++) {
      const lz = gz - hMinZ
      const gRow = sx * (gz + sz * gy)
      for (let gx = sMinX; gx <= sMaxX; gx++) {
        const gIdx = gx + gRow
        const cell = grid.get(gx - hMinX, ly, gz - hMinZ)
        const p = cell ? compiled.wfcTileset.protoIndex(cell.tileId, cell.rotation) : compiled.neutralProtoIndex
        const resolved = resolvePrototypeToSpot(compiled, spotBytes[gIdx], p, reservedSpots[gIdx] !== 0)
        subtypeIndices[gIdx] = resolved.subtypeIdx
        transformIds[gIdx] = resolved.transformId
        solvedMask[gIdx] = 1
      }
    }
  }

  return {
    status: 'solved',
    steps: res.stats.steps,
    backtracks: res.stats.backtracks,
    restarts: res.stats.restarts,
    preCollapsedSpots: preCollapsedCount,
    wfcSpots: choiceCount
  }
}

/** Compute deterministic per-instance visual attributes (subtle architectural tint, wear, emission) for a spot. */
function computeInstanceAttributes(
  seed: number,
  x: number,
  y: number,
  z: number,
  tags: readonly string[] | undefined,
  litWindowRatio: number
): {
  readonly tintR: number
  readonly tintG: number
  readonly tintB: number
  readonly wear: number
  readonly emission: number
} {
  const h = hashSeed(seed, x, y, z)
  const u1 = ((h & 0xffff) / 0xffff) * 2 - 1 // [-1, 1]
  const u2 = ((h >>> 16) & 0xff) / 0xff // [0, 1]
  const u3 = ((h >>> 24) & 0xff) / 0xff // [0, 1]

  // Tight neutral limestone/concrete variation (zero cartoon colour shifts).
  const tone = 0.98 + u1 * 0.045
  const warmShift = (u2 - 0.5) * 0.025
  const tintR = Math.round((tone + warmShift) * 1000) / 1000
  const tintG = Math.round(tone * 1000) / 1000
  const tintB = Math.round((tone - warmShift) * 1000) / 1000

  // Slightly higher weathering near ground level and exposed upper rooflines.
  const groundBoost = y === 0 ? 0.16 : 0
  const wear = Math.round(Math.min(1, 0.08 + u2 * 0.28 + groundBoost) * 1000) / 1000

  const isWindowed =
    tags !== undefined &&
    (tags.includes('window') || tags.includes('storefront') || tags.includes('balcony') || tags.includes('skylight'))
  const emission =
    isWindowed && u3 < litWindowRatio
      ? Math.round((0.35 + (u3 / Math.max(0.01, litWindowRatio)) * 0.45) * 1000) / 1000
      : 0

  return { tintR, tintG, tintB, wear, emission }
}

/**
 * Convert a {@link DetailSolution} into generator-agnostic {@link SynthesisPlacement} items ready for
 * {@link InstancedSynthesisView} or {@link VolumeInstancedView}.
 */
export function detailSolutionToPlacements(
  solution: DetailSolution,
  compiled: CompiledConfigSet,
  options: DetailSolveOptions = {},
  spotBounds?: VolumeBounds
): SynthesisPlacement[] {
  const [sx, sy, sz] = solution.spotDims
  const [cellX, cellY, cellZ] = compiled.manifest.cellSize
  const origin = options.origin ?? [0, 0, 0]
  const center = options.centerFootprint ?? true
  const seed = options.seed ?? 1
  const includeAttrs = options.includeInstanceAttributes ?? true
  const litRatio = options.litWindowRatio ?? 0.35
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE

  const offsetX = origin[0] - (center ? ((sx - 1) * cellX) / 2 : 0)
  const offsetY = origin[1]
  const offsetZ = origin[2] - (center ? ((sz - 1) * cellZ) / 2 : 0)

  const x0 = spotBounds ? Math.max(0, spotBounds.min[0]) : 0
  const y0 = spotBounds ? Math.max(0, spotBounds.min[1]) : 0
  const z0 = spotBounds ? Math.max(0, spotBounds.min[2]) : 0
  const x1 = spotBounds ? Math.min(sx - 1, spotBounds.max[0]) : sx - 1
  const y1 = spotBounds ? Math.min(sy - 1, spotBounds.max[1]) : sy - 1
  const z1 = spotBounds ? Math.min(sz - 1, spotBounds.max[2]) : sz - 1

  const placements: SynthesisPlacement[] = []

  for (let y = y0; y <= y1; y++) {
    const cy = Math.floor(y / chunkSize[1])
    for (let z = z0; z <= z1; z++) {
      const cz = Math.floor(z / chunkSize[2])
      const rowBase = sx * (z + sz * y)
      for (let x = x0; x <= x1; x++) {
        const idx = x + rowBase
        if (solution.reservedSpots[idx] !== 0) continue
        const subIdx = solution.subtypeIndices[idx]
        if (subIdx < 0) continue
        const sub = compiled.subtypes[subIdx]
        if (sub.def.mesh === null) continue

        const tId = solution.transformIds[idx] as TransformId
        const { k, mirror } = unpackTransformId(tId)
        const { rotation, scale } = transformIdToEulerAndScale(tId)
        const byte = solution.spotBytes[idx]
        const cx = Math.floor(x / chunkSize[0])

        const meta: Record<string, number | string> = {
          spotX: x,
          spotY: y,
          spotZ: z,
          byte,
          canonical: sub.canonical,
          transformId: tId,
          k,
          mirror: mirror ? 1 : 0,
          chunkX: cx,
          chunkY: cy,
          chunkZ: cz
        }
        if (includeAttrs) {
          const attrs = computeInstanceAttributes(seed, x, y, z, sub.def.tags, litRatio)
          meta.tintR = attrs.tintR
          meta.tintG = attrs.tintG
          meta.tintB = attrs.tintB
          meta.wear = attrs.wear
          meta.emission = attrs.emission
        }

        placements.push({
          assetId: sub.def.id,
          position: [offsetX + x * cellX, offsetY + y * cellY, offsetZ + z * cellZ],
          rotation,
          scale,
          tags: sub.def.tags,
          meta
        })
      }
    }
  }

  for (let i = 0; i < solution.multiBlockPlacements.length; i++) {
    const mb = solution.multiBlockPlacements[i]
    const [ax, ay, az] = mb.anchor
    if (ax < x0 || ax > x1 || ay < y0 || ay > y1 || az < z0 || az > z1) continue
    const basePlacement = multiBlockToSynthesisPlacement(mb, solution.spotDims, compiled.manifest.cellSize, {
      origin,
      centerFootprint: center
    })
    if (includeAttrs) {
      const attrs = computeInstanceAttributes(seed, ax, ay, az, mb.tags, litRatio)
      placements.push({
        ...basePlacement,
        meta: {
          ...basePlacement.meta,
          chunkX: Math.floor(ax / chunkSize[0]),
          chunkY: Math.floor(ay / chunkSize[1]),
          chunkZ: Math.floor(az / chunkSize[2]),
          tintR: attrs.tintR,
          tintG: attrs.tintG,
          tintB: attrs.tintB,
          wear: attrs.wear,
          emission: attrs.emission
        }
      })
    } else {
      placements.push(basePlacement)
    }
  }

  return placements
}

/**
 * Partition a solved {@link DetailSolution} into `chunkSize` (default `16×8×16`) spatial {@link VolumeChunk}s.
 * Empty chunks (zero placements) are omitted.
 */
export function buildVolumeChunks(
  solution: DetailSolution,
  compiled: CompiledConfigSet,
  options: DetailSolveOptions = {}
): VolumeChunk[] {
  const [sx, sy, sz] = solution.spotDims
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE
  const [cw, ch, cd] = chunkSize
  const chunksX = Math.ceil(sx / cw)
  const chunksY = Math.ceil(sy / ch)
  const chunksZ = Math.ceil(sz / cd)

  const chunks: VolumeChunk[] = []
  for (let cy = 0; cy < chunksY; cy++) {
    const y0 = cy * ch
    const y1 = Math.min(sy - 1, y0 + ch - 1)
    for (let cz = 0; cz < chunksZ; cz++) {
      const z0 = cz * cd
      const z1 = Math.min(sz - 1, z0 + cd - 1)
      for (let cx = 0; cx < chunksX; cx++) {
        const x0 = cx * cw
        const x1 = Math.min(sx - 1, x0 + cw - 1)
        const spotBounds: VolumeBounds = { min: [x0, y0, z0], max: [x1, y1, z1] }
        const placements = detailSolutionToPlacements(solution, compiled, options, spotBounds)
        if (placements.length === 0) continue
        chunks.push({
          coords: [cx, cy, cz],
          key: `${cx},${cy},${cz}`,
          spotBounds,
          placements
        })
      }
    }
  }
  return chunks
}

/**
 * Run a complete dual-grid pipeline solve (configuration layer -> multi-block stamping -> chunked detail WFC)
 * for a {@link VolumeGrid} and {@link ConfigSetManifest}.
 */
export function solveVolumeDetail(
  grid: VolumeGrid,
  configSet: ConfigSetManifest | CompiledConfigSet,
  options: DetailSolveOptions = {}
): DetailSolution {
  const session = new VolumeDetailSession(grid, configSet, options)
  return session.solveFull()
}

/**
 * Stateful dual-grid building synthesis session combining {@link VolumeGrid}, {@link ConfigurationLayer},
 * multi-block stamping, chunked detail WFC, and fast incremental local re-solve.
 */
export class VolumeDetailSession {
  /** Underlying occupancy lattice. */
  readonly grid: VolumeGrid
  /** Precompiled configuration set and shared WFC solver. */
  readonly compiled: CompiledConfigSet
  /** Incremental corner-configuration layer synced to {@link grid}. */
  readonly configLayer: ConfigurationLayer

  private currentOptions: DetailSolveOptions
  private subtypeIndices: Int16Array
  private transformIds: Uint8Array
  private reservedSpots: Uint8Array
  private solvedMask: Uint8Array
  private multiBlockPlacements: MultiBlockPlacement[] = []
  private lastSolution: DetailSolution | null = null
  private yMasks: Uint32Array[] = []
  private preparedRules: PreparedRule[] = []

  /** Create a new synthesis session for `grid` and `configSet`. Call {@link solveFull} to initialize. */
  constructor(grid: VolumeGrid, configSet: ConfigSetManifest | CompiledConfigSet, options: DetailSolveOptions = {}) {
    this.grid = grid
    this.compiled = 'wfcTileset' in configSet ? configSet : compileConfigSet(configSet)
    this.configLayer = new ConfigurationLayer(grid)
    this.currentOptions = { ...options }
    const total = this.configLayer.length
    this.subtypeIndices = new Int16Array(total).fill(-1)
    this.transformIds = new Uint8Array(total)
    this.reservedSpots = new Uint8Array(total)
    this.solvedMask = new Uint8Array(total)
    this.rebuildRuleCaches()
  }

  /** Current solve options snapshot. */
  get options(): Readonly<DetailSolveOptions> {
    return this.currentOptions
  }

  /** Most recent {@link DetailSolution}, or `null` before first solve. */
  get solution(): DetailSolution | null {
    return this.lastSolution
  }

  /** Update solve options (call {@link solveFull} afterwards if seed/rules changed). */
  setOptions(partial: Partial<DetailSolveOptions>): this {
    this.currentOptions = { ...this.currentOptions, ...partial }
    this.rebuildRuleCaches()
    return this
  }

  private rebuildRuleCaches(): void {
    const sy = this.configLayer.spotDims[1]
    const enforceGround = this.currentOptions.enforceGroundTag ?? true
    this.yMasks = new Array(sy)
    for (let y = 0; y < sy; y++) {
      this.yMasks[y] = buildGlobalYMask(this.compiled, y, enforceGround)
    }
    this.preparedRules = prepareRules(this.compiled, this.configLayer.spotDims, this.currentOptions)
  }

  /** Run a full solve across all 16×8×16 chunks of the volume. */
  solveFull(): DetailSolution {
    const t0 = nowMs()
    this.configLayer.recomputeAll()
    this.grid.clearDirty()

    const spotDims = this.configLayer.spotDims
    const [sx, sy, sz] = spotDims
    const total = sx * sy * sz
    this.subtypeIndices.fill(-1)
    this.transformIds.fill(0)
    this.reservedSpots.fill(0)
    this.solvedMask.fill(0)

    const seed = this.currentOptions.seed ?? 1
    const enableMb = this.currentOptions.enableMultiBlocks ?? true
    const mbDefs = this.compiled.manifest.multiBlocks ?? []
    if (enableMb && mbDefs.length > 0 && total > 0) {
      const mbRes = stampMultiBlocks(this.grid, mbDefs, {
        seed,
        reservedSpots: this.reservedSpots,
        globalMinSpacing: this.currentOptions.multiBlockGlobalMinSpacing ?? 0
      })
      this.multiBlockPlacements = [...mbRes.placements]
    } else {
      this.multiBlockPlacements = []
    }

    const chunkSize = this.currentOptions.chunkSize ?? DEFAULT_CHUNK_SIZE
    const [cw, ch, cd] = chunkSize
    const chunksX = Math.ceil(sx / cw)
    const chunksY = Math.ceil(sy / ch)
    const chunksZ = Math.ceil(sz / cd)
    const maxBacktracks = this.currentOptions.maxBacktracks ?? 128
    const maxRestarts = this.currentOptions.maxRestarts ?? 8

    let totalSteps = 0
    let totalBacktracks = 0
    let totalRestarts = 0
    let totalPreCollapsed = 0
    let totalWfc = 0
    let activeChunks = 0
    let finalStatus: SynthesisStatus = 'solved'

    for (let cy = 0; cy < chunksY && finalStatus === 'solved'; cy++) {
      const y0 = cy * ch
      const y1 = Math.min(sy - 1, y0 + ch - 1)
      for (let cz = 0; cz < chunksZ && finalStatus === 'solved'; cz++) {
        const z0 = cz * cd
        const z1 = Math.min(sz - 1, z0 + cd - 1)
        for (let cx = 0; cx < chunksX && finalStatus === 'solved'; cx++) {
          const x0 = cx * cw
          const x1 = Math.min(sx - 1, x0 + cw - 1)
          const chunkSeed = hashSeed(seed, cx, cy, cz)
          const bounds: VolumeBounds = { min: [x0, y0, z0], max: [x1, y1, z1] }

          let outcome = solveDetailRegion(
            this.compiled,
            spotDims,
            this.configLayer.spots,
            this.reservedSpots,
            this.subtypeIndices,
            this.transformIds,
            this.solvedMask,
            bounds,
            this.yMasks,
            this.preparedRules,
            chunkSeed,
            maxBacktracks,
            maxRestarts,
            true
          )

          // If pinned neighbor border caused a contradiction on a chunk edge, retry unpinned on this chunk.
          if (outcome.status !== 'solved') {
            outcome = solveDetailRegion(
              this.compiled,
              spotDims,
              this.configLayer.spots,
              this.reservedSpots,
              this.subtypeIndices,
              this.transformIds,
              this.solvedMask,
              bounds,
              this.yMasks,
              this.preparedRules,
              hashSeed(chunkSeed, 1),
              maxBacktracks,
              maxRestarts,
              false
            )
          }

          totalSteps += outcome.steps
          totalBacktracks += outcome.backtracks
          totalRestarts += outcome.restarts
          totalPreCollapsed += outcome.preCollapsedSpots
          totalWfc += outcome.wfcSpots
          if (outcome.wfcSpots > 0) activeChunks++
          if (outcome.status !== 'solved') {
            finalStatus = outcome.status
          }
        }
      }
    }

    const solution: DetailSolution = {
      spotDims,
      spotBytes: this.configLayer.spots,
      subtypeIndices: this.subtypeIndices,
      transformIds: this.transformIds,
      reservedSpots: this.reservedSpots,
      multiBlockPlacements: this.multiBlockPlacements,
      status: finalStatus,
      stats: {
        elapsedMs: nowMs() - t0,
        steps: totalSteps,
        backtracks: totalBacktracks,
        restarts: totalRestarts,
        preCollapsedSpots: totalPreCollapsed,
        wfcSpots: totalWfc,
        activeChunks,
        multiBlocksPlaced: this.multiBlockPlacements.length,
        localMarginUsed: 0
      }
    }
    this.lastSolution = solution
    return solution
  }

  /**
   * Synchronize pending edits from `this.grid` and perform an incremental local re-solve:
   * - Recomputes only affected configuration spots (`<= 8` for a 1-point edit).
   * - Invalidates affected spots + 1-spot margin (and any overlapping multi-blocks).
   * - Re-runs local WFC with outer neighbors pinned, widening the margin (`1 -> 2 -> 4 -> 8 -> full`) on contradiction.
   */
  solveIncremental(explicitDirtySpotBounds?: VolumeBounds): {
    readonly solution: DetailSolution
    readonly recomputedConfigSpots: number
    readonly invalidatedBounds: VolumeBounds | null
  } {
    if (!this.lastSolution) {
      const solution = this.solveFull()
      return {
        solution,
        recomputedConfigSpots: this.configLayer.length,
        invalidatedBounds:
          this.configLayer.length > 0
            ? {
                min: [0, 0, 0],
                max: [
                  this.configLayer.spotDims[0] - 1,
                  this.configLayer.spotDims[1] - 1,
                  this.configLayer.spotDims[2] - 1
                ]
              }
            : null
      }
    }

    const t0 = nowMs()
    const cfgUpdate = this.configLayer.syncFromGrid()
    let dirtyBounds = explicitDirtySpotBounds ?? cfgUpdate.changedBounds
    if (!dirtyBounds) {
      return {
        solution: this.lastSolution,
        recomputedConfigSpots: cfgUpdate.recomputedCount,
        invalidatedBounds: null
      }
    }

    const spotDims = this.configLayer.spotDims
    const [sx, sy, sz] = spotDims
    const seed = this.currentOptions.seed ?? 1
    const enableMb = this.currentOptions.enableMultiBlocks ?? true
    const mbDefs = this.compiled.manifest.multiBlocks ?? []

    // Unreserve any existing multi-blocks whose footprint intersects dirtyBounds.
    if (enableMb && mbDefs.length > 0) {
      const surviving: MultiBlockPlacement[] = []
      let minX = dirtyBounds.min[0]
      let minY = dirtyBounds.min[1]
      let minZ = dirtyBounds.min[2]
      let maxX = dirtyBounds.max[0]
      let maxY = dirtyBounds.max[1]
      let maxZ = dirtyBounds.max[2]

      for (let i = 0; i < this.multiBlockPlacements.length; i++) {
        const mb = this.multiBlockPlacements[i]
        const mx0 = mb.anchor[0]
        const my0 = mb.anchor[1]
        const mz0 = mb.anchor[2]
        const mx1 = mx0 + mb.spotSize[0] - 1
        const my1 = my0 + mb.spotSize[1] - 1
        const mz1 = mz0 + mb.spotSize[2] - 1
        const overlaps = mx0 <= maxX && mx1 >= minX && my0 <= maxY && my1 >= minY && mz0 <= maxZ && mz1 >= minZ
        if (!overlaps) {
          surviving.push(mb)
          continue
        }
        // Clear reservation and expand dirtyBounds to cover the removed multi-block.
        for (let y = my0; y <= my1; y++) {
          for (let z = mz0; z <= mz1; z++) {
            const rowBase = sx * (z + sz * y)
            for (let x = mx0; x <= mx1; x++) {
              this.reservedSpots[x + rowBase] = 0
            }
          }
        }
        if (mx0 < minX) minX = mx0
        if (my0 < minY) minY = my0
        if (mz0 < minZ) minZ = mz0
        if (mx1 > maxX) maxX = mx1
        if (my1 > maxY) maxY = my1
        if (mz1 > maxZ) maxZ = mz1
      }

      // Locally re-stamp multi-blocks around the dirty region.
      const pad = 2
      const mbSearchBounds: VolumeBounds = {
        min: [Math.max(0, minX - pad), Math.max(0, minY - pad), Math.max(0, minZ - pad)],
        max: [Math.min(sx - 1, maxX + pad), Math.min(sy - 1, maxY + pad), Math.min(sz - 1, maxZ + pad)]
      }
      const mbRes = stampMultiBlocks(this.grid, mbDefs, {
        seed: hashSeed(seed, minX, minY, minZ),
        bounds: mbSearchBounds,
        reservedSpots: this.reservedSpots,
        existingPlacements: surviving,
        globalMinSpacing: this.currentOptions.multiBlockGlobalMinSpacing ?? 0
      })
      for (const np of mbRes.placements) {
        surviving.push(np)
        const nx0 = np.anchor[0]
        const ny0 = np.anchor[1]
        const nz0 = np.anchor[2]
        const nx1 = nx0 + np.spotSize[0] - 1
        const ny1 = ny0 + np.spotSize[1] - 1
        const nz1 = nz0 + np.spotSize[2] - 1
        if (nx0 < minX) minX = nx0
        if (ny0 < minY) minY = ny0
        if (nz0 < minZ) minZ = nz0
        if (nx1 > maxX) maxX = nx1
        if (ny1 > maxY) maxY = ny1
        if (nz1 > maxZ) maxZ = nz1
      }
      this.multiBlockPlacements = surviving
      dirtyBounds = { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
    }

    const maxBacktracks = this.currentOptions.maxBacktracks ?? 128
    const maxRestarts = this.currentOptions.maxRestarts ?? 8

    // Try widening local margins (1 -> 2 -> 4 -> 8) with outer neighbors fixed; fall back to full solve if needed.
    const margins = [1, 2, 4, 8]
    let outcome: SubgridSolveOutcome | null = null
    let usedMargin = 1
    let solvedBounds: VolumeBounds = dirtyBounds

    for (let mi = 0; mi < margins.length; mi++) {
      const m = margins[mi]
      usedMargin = m
      solvedBounds = {
        min: [
          Math.max(0, dirtyBounds.min[0] - m),
          Math.max(0, dirtyBounds.min[1] - m),
          Math.max(0, dirtyBounds.min[2] - m)
        ],
        max: [
          Math.min(sx - 1, dirtyBounds.max[0] + m),
          Math.min(sy - 1, dirtyBounds.max[1] + m),
          Math.min(sz - 1, dirtyBounds.max[2] + m)
        ]
      }
      const localSeed = hashSeed(seed, solvedBounds.min[0], solvedBounds.min[1], solvedBounds.min[2], m)
      outcome = solveDetailRegion(
        this.compiled,
        spotDims,
        this.configLayer.spots,
        this.reservedSpots,
        this.subtypeIndices,
        this.transformIds,
        this.solvedMask,
        solvedBounds,
        this.yMasks,
        this.preparedRules,
        localSeed,
        maxBacktracks,
        maxRestarts,
        true
      )
      if (outcome.status === 'solved') break
    }

    if (!outcome || outcome.status !== 'solved') {
      const full = this.solveFull()
      return {
        solution: full,
        recomputedConfigSpots: cfgUpdate.recomputedCount,
        invalidatedBounds: { min: [0, 0, 0], max: [sx - 1, sy - 1, sz - 1] }
      }
    }

    const solution: DetailSolution = {
      spotDims,
      spotBytes: this.configLayer.spots,
      subtypeIndices: this.subtypeIndices,
      transformIds: this.transformIds,
      reservedSpots: this.reservedSpots,
      multiBlockPlacements: this.multiBlockPlacements,
      status: outcome.status,
      stats: {
        elapsedMs: nowMs() - t0,
        steps: outcome.steps,
        backtracks: outcome.backtracks,
        restarts: outcome.restarts,
        preCollapsedSpots: outcome.preCollapsedSpots,
        wfcSpots: outcome.wfcSpots,
        activeChunks: outcome.wfcSpots > 0 ? 1 : 0,
        multiBlocksPlaced: this.multiBlockPlacements.length,
        localMarginUsed: usedMargin
      }
    }
    this.lastSolution = solution
    return {
      solution,
      recomputedConfigSpots: cfgUpdate.recomputedCount,
      invalidatedBounds: solvedBounds
    }
  }

  /** Hydrate internal solved state from an external (e.g. Web Worker) {@link DetailSolution}. */
  adoptSolution(solution: DetailSolution): void {
    this.configLayer.spots.set(solution.spotBytes)
    this.subtypeIndices.set(solution.subtypeIndices)
    this.transformIds.set(solution.transformIds)
    this.reservedSpots.set(solution.reservedSpots)
    this.solvedMask.fill(1)
    this.multiBlockPlacements = [...solution.multiBlockPlacements]
    this.lastSolution = {
      ...solution,
      spotBytes: this.configLayer.spots,
      subtypeIndices: this.subtypeIndices,
      transformIds: this.transformIds,
      reservedSpots: this.reservedSpots
    }
  }

  /** Emit all placements for the current solution (or for an optional spot sub-box). */
  toPlacements(spotBounds?: VolumeBounds): SynthesisPlacement[] {
    if (!this.lastSolution) return []
    return detailSolutionToPlacements(this.lastSolution, this.compiled, this.currentOptions, spotBounds)
  }

  /** Partition the current solution into `16×8×16` spatial {@link VolumeChunk}s. */
  toChunks(): VolumeChunk[] {
    if (!this.lastSolution) return []
    return buildVolumeChunks(this.lastSolution, this.compiled, this.currentOptions)
  }
}
