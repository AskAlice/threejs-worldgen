import { Suspense, useRef } from 'react'
import { button, useControls } from 'leva'
import {
  Building,
  BuildingColliders,
  Carve,
  ConfigSet,
  Fill,
  Volume,
  WFCBuilding,
  useVolume,
  type VolumeBuildingHandle,
  type VolumeController,
  type VolumePickMode
} from 'threejs-wave-function-collapse/react'
import { DemoWorld, View, mount, useHud } from '../../shared/r3f-shared'

const NEIGHBOR_LOT: readonly (readonly [number, number])[] = [
  [0, 0],
  [21, 0],
  [21, 18],
  [0, 18]
]

const params = new URLSearchParams(location.search)
const configSetUrl = params.get('configset')

/** Core R3F voxel editor (~25 lines of JSX): click faces to add, Shift+click to carve, hover highlights via aTint. */
function VolumeEditorBuilding({
  seed,
  variant,
  tool,
  animateCollapse,
  showColliders,
  buildingRef
}: {
  readonly seed: number
  readonly variant: string
  readonly tool: VolumePickMode
  readonly animateCollapse: boolean
  readonly showColliders: boolean
  readonly buildingRef: React.RefObject<VolumeBuildingHandle | null>
}) {
  const volume = useVolume()
  return (
    <>
      <WFCBuilding
        ref={buildingRef}
        seed={seed}
        variant={variant}
        pickMode={tool}
        animateCollapse={animateCollapse}
        onPointPick={(p) => volume.toggle(p)}
      />
      <BuildingColliders debug={showColliders} />
    </>
  )
}

function Scene() {
  const volumeRef = useRef<VolumeController | null>(null)
  const buildingRef = useRef<VolumeBuildingHandle | null>(null)

  const { seed, variant, tool, animateCollapse, showColliders } = useControls(
    'Volume Editor',
    {
      tool: { value: 'auto' as VolumePickMode, options: ['auto', 'add', 'remove'] },
      seed: { value: 7, min: 1, max: 999, step: 1 },
      variant: {
        value: 'auto',
        options: ['auto', 'default', 'brownstone', 'limestone', 'industrial', 'concrete', 'slate']
      },
      animateCollapse: false,
      showColliders: false,
      Undo: button(() => void volumeRef.current?.undo()),
      Redo: button(() => void volumeRef.current?.redo()),
      Reset: button(() => void volumeRef.current?.reset())
    },
    { collapsed: true }
  )

  useHud(() => {
    const h = buildingRef.current
    if (!h) return 'threejs-wave-function-collapse · R3F volume editor · initializing…'
    const s = h.stats
    return [
      `threejs-wave-function-collapse · R3F volume editor (click add · shift+click carve · hover aTint)`,
      `status ${s.status} · progress ${(s.progress * 100).toFixed(0)}% · seed ${seed} · variant ${variant}`,
      `solve ${s.elapsedMs.toFixed(2)} ms · wfc spots ${s.wfcSpots} · pre-collapsed ${s.preCollapsedSpots} · multi-blocks ${s.multiBlocksPlaced}`,
      `occupied ${s.occupiedPoints} pts · colliders ${s.colliders} boxes · draw calls ${s.drawCalls} · instances ${s.instances}`
    ].join('\n')
  })

  return (
    <>
      <DemoWorld
        omit={[]}
        flatPad={{ radius: 48, falloff: 120, elevation: -0.06 }}
        clearRadius={56}
        target={[4, 7, 0]}
        extent={55}
        sunElevation={34}
        sunAzimuth={220}
      />
      <View position={[38, 28, 42]} target={[6, 7.5, 0]} />

      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[88, 88]} />
        <meshStandardMaterial color="#8d908d" roughness={0.94} metalness={0.02} />
      </mesh>
      <gridHelper args={[72, 24, '#5a5f63', '#73787c']} position={[6, 0.015, 0]} />

      <Suspense fallback={null}>
        <ConfigSet src={configSetUrl}>
          <Volume ref={volumeRef} cell={[3, 3.2, 3]} dims={[16, 10, 16]} seed={seed} origin={[-8, 0, 0]}>
            <Fill
              box={[
                [3, 0, 3],
                [12, 4, 12]
              ]}
            />
            <Carve
              box={[
                [6, 0, 6],
                [9, 4, 9]
              ]}
            />
            <Fill
              box={[
                [3, 5, 3],
                [12, 6, 5]
              ]}
            />
            <Fill
              box={[
                [3, 5, 6],
                [5, 5, 10]
              ]}
            />
            <Carve
              box={[
                [3, 0, 11],
                [4, 6, 12]
              ]}
            />
            <VolumeEditorBuilding
              seed={seed}
              variant={variant}
              tool={tool as VolumePickMode}
              animateCollapse={animateCollapse}
              showColliders={showColliders}
              buildingRef={buildingRef}
            />
          </Volume>

          <Building lot={NEIGHBOR_LOT} style="limestone" floors={[3, 6]} seed={seed + 2} origin={[26, 0, -2]} />
        </ConfigSet>
      </Suspense>
    </>
  )
}

mount(<Scene />, { fov: 44, near: 0.2, far: 350_000, position: [38, 28, 42] })
