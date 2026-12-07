import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three/webgpu'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { useThree } from '@react-three/fiber'
import { levaStore, useControls } from 'leva'
import {
  WFCBuilding,
  createSyntheticBuildingAssetLibrary,
  createSyntheticBuildingTileset,
  loadAssetLibrary,
  loadTilesetManifest,
  type AssetLibrary,
  type TilesetManifest,
  type Vec3,
  type WFCModelImpl
} from 'threejs-wave-function-collapse/react'
import { FOOTPRINT_PRESETS, buildFootprintPreset, panels, type FootprintPreset } from '../shared/wfc.panel'
import { Backdrop, View, mount, useHud, useSpec, type V3 } from '../../shared/r3f-shared'

const spec = panels['threejs-wave-function-collapse']

const params = new URLSearchParams(location.search)
const fpParam = params.get('footprint') as FootprintPreset | null
const initialFootprint: FootprintPreset = fpParam && FOOTPRINT_PRESETS.includes(fpParam) ? fpParam : 'l-shape'
const seedParam = Number(params.get('seed'))
const initialSeed = Number.isInteger(seedParam) && seedParam > 0 ? seedParam : null
const initialVariant = params.get('variant')

const parseVec3Param = (raw: string | null): V3 | null => {
  if (!raw) return null
  const parts = raw.split(',').map(Number)
  return parts.length === 3 && parts.every(Number.isFinite) ? [parts[0], parts[1], parts[2]] : null
}
const initialCamPos: V3 = parseVec3Param(params.get('cam')) ?? [28, 22, 30]
const initialCamTarget: V3 = parseVec3Param(params.get('target')) ?? [0, 6, 0]

interface LoadedTilesetBundle {
  readonly manifest: TilesetManifest
  readonly library: AssetLibrary
  readonly usedFallback: boolean
  readonly loadedUrl: string | null
}

function resolveTilesetCandidates(): readonly string[] | null {
  const params = new URLSearchParams(location.search)
  const tilesetParam = params.get('tileset')
  if (params.has('synthetic') || tilesetParam === 'synthetic') return null
  if (tilesetParam) return [tilesetParam]
  return ['/assets/wfc/tileset.json']
}

function Scene() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const sunRef = useRef<THREE.DirectionalLight>(null)
  const [bundle, setBundle] = useState<LoadedTilesetBundle | null>(null)

  useLayoutEffect(() => {
    const sun = sunRef.current
    if (!sun) return
    sun.shadow.bias = -0.0005
    sun.shadow.normalBias = 0.04
    Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 5, far: 150 })
    sun.shadow.camera.updateProjectionMatrix()
  }, [])

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl as unknown as THREE.WebGPURenderer)
    const room = new RoomEnvironment()
    const envTarget = pmrem.fromScene(room, 0.04)
    room.dispose()
    pmrem.dispose()
    scene.environment = envTarget.texture
    scene.environmentIntensity = 0.5
    return () => {
      if (scene.environment === envTarget.texture) scene.environment = null
      envTarget.dispose()
    }
  }, [gl, scene])

  useEffect(() => {
    let cancelled = false
    let ownedLibrary: AssetLibrary | null = null

    async function load() {
      const candidates = resolveTilesetCandidates()
      if (candidates) {
        for (const url of candidates) {
          try {
            const manifest = await loadTilesetManifest(url)
            const baseUrl = url.includes('/') ? url.slice(0, url.lastIndexOf('/') + 1) : ''
            const library = await loadAssetLibrary(manifest, { baseUrl, renderer: gl })
            if (cancelled) {
              library.dispose()
              return
            }
            ownedLibrary = library
            setBundle({ manifest, library, usedFallback: false, loadedUrl: url })
            return
          } catch {
            // Try next candidate or fall back to synthetic tileset.
          }
        }
      }
      const manifest = createSyntheticBuildingTileset()
      const library = createSyntheticBuildingAssetLibrary(manifest)
      if (cancelled) {
        library.dispose()
        return
      }
      ownedLibrary = library
      setBundle({ manifest, library, usedFallback: true, loadedUrl: null })
    }

    void load()
    return () => {
      cancelled = true
      ownedLibrary?.dispose()
      setBundle(null)
    }
  }, [gl])

  const wfc = useSpec('WFCModel', spec.WFCModel)
  const { footprintPreset } = useControls('Sandbox', {
    footprintPreset: { value: initialFootprint, options: [...FOOTPRINT_PRESETS] }
  })

  useEffect(() => {
    if (initialSeed !== null) levaStore.setValueAtPath('WFCModel.seed', initialSeed, false)
    if (initialVariant) levaStore.setValueAtPath('WFCModel.materialVariant', initialVariant, false)
  }, [])

  const size = useMemo<Vec3>(() => {
    const raw = (wfc.size as Vec3 | undefined) ?? [10, 5, 10]
    return [
      Math.max(3, Math.min(20, Math.round(raw[0]))),
      Math.max(2, Math.min(12, Math.round(raw[1]))),
      Math.max(3, Math.min(20, Math.round(raw[2])))
    ]
  }, [wfc.size])

  const footprint = useMemo(() => buildFootprintPreset(footprintPreset, size), [footprintPreset, size])
  const modelRef = useRef<WFCModelImpl | null>(null)

  useHud(() => {
    const m = modelRef.current
    if (!bundle || !m) return 'loading tileset…'
    const s = m.stats()
    const sourceLabel = bundle.usedFallback
      ? `synthetic (${bundle.manifest.tiles.length} base tiles → ${m.solver.compiled.protoCount} rotated)`
      : `${bundle.manifest.name} (real GLBs · ${bundle.manifest.tiles.length} base tiles → ${m.solver.compiled.protoCount} rotated)`
    return [
      `threejs-wave-function-collapse · R3F · ${sourceLabel}`,
      `grid ${size[0]}×${size[1]}×${size[2]} · footprint ${footprintPreset} · seed ${wfc.seed} · palette ${s.materialVariant} · status ${s.status}`,
      `solve ${s.solveMs.toFixed(2)} ms · steps ${s.steps} · backtracks ${s.backtracks} · restarts ${s.restarts}`,
      `placements ${s.placements} · draw calls ${s.drawCalls} · instances ${s.instances}`
    ].join('\n')
  })

  return (
    <>
      <Backdrop color="#a7cbe8" fog={[90, 260]} />
      <directionalLight
        ref={sunRef}
        position={[35, 52, 28]}
        color="#fff2dc"
        intensity={3.0}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0005}
        shadow-normalBias={0.04}
      />
      <hemisphereLight color="#d4e6ff" groundColor="#6a6156" intensity={1.1} />
      <View position={initialCamPos} target={initialCamTarget} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[180, 180]} />
        <meshStandardMaterial color="#7a7f78" roughness={0.94} />
      </mesh>
      <gridHelper args={[90, 30, '#444b48', '#606662']} position={[0, 0.01, 0]} />
      {bundle && (
        <WFCBuilding
          ref={modelRef}
          manifest={bundle.manifest}
          library={bundle.library}
          {...wfc}
          size={size}
          footprint={footprint}
        />
      )}
    </>
  )
}

mount(
  <Scene />,
  { fov: 48, near: 0.2, far: 600, position: initialCamPos },
  { toneMapping: THREE.ACESFilmicToneMapping }
)
