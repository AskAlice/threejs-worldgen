import { useEffect, useMemo, useRef } from 'react'
import { useControls } from 'leva'
import {
  WFCBuilding,
  createSyntheticBuildingAssetLibrary,
  createSyntheticBuildingTileset,
  type Vec3,
  type WFCModelImpl
} from 'threejs-wave-function-collapse/react'
import { FOOTPRINT_PRESETS, buildFootprintPreset, panels, type FootprintPreset } from '../shared/wfc.panel'
import { Daylight, View, mount, useHud, useSpec } from '../../shared/r3f-shared'

const spec = panels['threejs-wave-function-collapse']

function Scene() {
  const manifest = useMemo(() => createSyntheticBuildingTileset(), [])
  const library = useMemo(() => createSyntheticBuildingAssetLibrary(manifest), [manifest])
  useEffect(() => () => library.dispose(), [library])

  const wfc = useSpec('WFCModel', spec.WFCModel)
  const { footprintPreset } = useControls('Sandbox', {
    footprintPreset: { value: 'l-shape' as FootprintPreset, options: [...FOOTPRINT_PRESETS] }
  })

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
    if (!m) return 'solving…'
    const s = m.stats()
    return [
      `threejs-wave-function-collapse · R3F (${manifest.tiles.length} base tiles → ${m.solver.compiled.protoCount} rotated)`,
      `grid ${size[0]}×${size[1]}×${size[2]} · footprint ${footprintPreset} · seed ${wfc.seed} · status ${s.status}`,
      `solve ${s.solveMs.toFixed(2)} ms · steps ${s.steps} · backtracks ${s.backtracks} · restarts ${s.restarts}`,
      `placements ${s.placements} · draw calls ${s.drawCalls} · instances ${s.instances}`
    ].join('\n')
  })

  return (
    <>
      <Daylight target={[0, 6, 0]} extent={45} />
      <View position={[28, 22, 30]} target={[0, 6, 0]} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[180, 180]} />
        <meshStandardMaterial color="#7a7f78" roughness={0.94} />
      </mesh>
      <gridHelper args={[90, 30, '#444b48', '#606662']} position={[0, 0.01, 0]} />
      <WFCBuilding ref={modelRef} manifest={manifest} library={library} {...wfc} size={size} footprint={footprint} />
    </>
  )
}

mount(<Scene />, { fov: 48, near: 0.2, far: 600, position: [28, 22, 30] })
