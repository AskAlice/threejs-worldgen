import { useCallback, useEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { useControls } from 'leva'
import * as THREE from 'three/webgpu'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { createGdAssetCache, GD_FOOTPRINTS, GD_ROOF_STYLES, type GdFootprint, type GdRoofStyle } from 'threejs-city'
import { GdBuilding, type GdBuildingImpl } from '../../../packages/city/src/gd-building-react.tsx'
import { mount, useHud, View } from '../../shared/r3f-shared'

const BUILDING_TYPES = [
  'brownstone',
  'diner',
  'bakery',
  'fire-station',
  'library',
  'office-tower',
  'apartments',
  'town-hall',
  'cinema',
  'school',
  'ranch-house',
  'colonial',
  'craftsman',
  'cape-cod',
  'modern-farmhouse',
  'mid-century',
  'supermarket',
  'rv-park-office',
  'farmhouse',
  'barn',
  'machine-shed',
  'chicken-coop'
] as const

const params = new URLSearchParams(location.search)
const initialType =
  params.get('type') && (BUILDING_TYPES as readonly string[]).includes(params.get('type')!)
    ? params.get('type')!
    : 'brownstone'

function StudioEnvironment() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl as unknown as THREE.WebGPURenderer)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.background = new THREE.Color('#c3d6e8')
    scene.fog = new THREE.Fog('#c3d6e8', 110, 320)
    scene.environment = env
    scene.environmentIntensity = 0.5
    return () => {
      scene.environment = null
      env.dispose()
      pmrem.dispose()
    }
  }, [gl, scene])
  return null
}

function Scene() {
  const cache = useMemo(() => createGdAssetCache(), [])
  const [impl, setImpl] = useState<GdBuildingImpl | null>(null)
  const [camPos, setCamPos] = useState<[number, number, number]>([-16, 13, 18])
  const [camTarget, setCamTarget] = useState<[number, number, number]>([0, 5, -4])

  const controls = useControls('GD Building', {
    type: { value: initialType, options: [...BUILDING_TYPES] },
    seed: { value: 7, min: 0, max: 500, step: 1 },
    overrideForm: { value: false, label: 'Override Form' },
    footprint: { value: 'rect', options: [...GD_FOOTPRINTS] },
    roofStyle: { value: 'flat', options: [...GD_ROOF_STYLES] },
    setback: { value: 0, min: 0, max: 1, step: 0.05 },
    heightNoise: { value: 0, min: 0, max: 1, step: 0.05 },
    clutterDensity: { value: 0.3, min: 0, max: 1, step: 0.05 }
  })

  const handleBuild = useCallback((b: GdBuildingImpl) => {
    setImpl(b)
    const box = b.stats.bounds
    if (!box.isEmpty()) {
      const c = new THREE.Vector3()
      const s = new THREE.Vector3()
      box.getCenter(c)
      box.getSize(s)
      const r = Math.max(s.length() * 0.5, 4)
      const dist = r * 2.5
      setCamTarget([c.x, c.y * 0.92, c.z])
      setCamPos([c.x - dist * 0.56, c.y * 0.92 + dist * 0.36, c.z + dist * 0.74])
    }
  }, [])

  useHud(() => {
    if (!impl) return 'loading…'
    const s = impl.stats
    const o = impl.options
    return (
      `threejs-city · <GdBuilding> · ${impl.assets.typeSpec.name}\n` +
      `seed ${o.seed} · ${o.sizeX}x${o.sizeY}x${o.sizeZ} · ${o.footprint} · ${o.roofStyle}\n` +
      `${s.solidCells} cells · ${s.moduleInstances} modules + ${s.clutterInstances} clutter (${s.instancedMeshCount} InstancedMeshes)\n` +
      `${s.roofTriangles.toLocaleString()} roof tris · ${s.totalTriangles.toLocaleString()} total tris`
    )
  })

  const extraProps = controls.overrideForm
    ? {
        footprint: controls.footprint as GdFootprint,
        roofStyle: controls.roofStyle as GdRoofStyle,
        setback: controls.setback,
        heightNoise: controls.heightNoise,
        clutterDensity: controls.clutterDensity
      }
    : {}

  return (
    <>
      <StudioEnvironment />
      <hemisphereLight args={['#d7e6f7', '#6c685f', 0.85]} />
      <directionalLight
        position={[24, 34, 20]}
        intensity={3.1}
        color="#fff2dd"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-camera-left={-30}
        shadow-camera-right={30}
        shadow-camera-top={30}
        shadow-camera-bottom={-30}
        shadow-camera-near={1}
        shadow-camera-far={120}
      />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.003, 0]} receiveShadow>
        <planeGeometry args={[320, 320]} />
        <meshStandardMaterial color="#9ea19c" roughness={0.94} metalness={0} />
      </mesh>
      <GdBuilding type={controls.type} seed={controls.seed} cache={cache} onBuild={handleBuild} {...extraProps} />
      <View position={camPos} target={camTarget} />
    </>
  )
}

mount(<Scene />, { fov: 42, near: 0.15, far: 600 })
