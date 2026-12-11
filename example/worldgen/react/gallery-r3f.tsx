import * as THREE from 'three/webgpu'
import { useEffect, useMemo, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Grass, type GrassImpl } from 'threejs-grass/react'
import type { ScatterImpl } from 'threejs-scatter/react'
import { Forest } from 'threejs-trees/react'
import { defaults, type AssetDef } from 'threejs-worldgen/react'
import { exposeScatterForDebug } from '../../shared/demo-shot'
import { getDemoLoader } from '../../shared/loading'
import { DemoWorld, mount, useDemoWorld, useOptions } from '../../shared/r3f-shared'
import {
  GALLERY_GRASS,
  GALLERY_OMIT,
  GALLERY_SCATTER,
  GALLERY_SKY,
  GALLERY_TERRAIN,
  GALLERY_VEGETATION,
  GALLERY_WATER,
  Gallery,
  bindGalleryPanel,
  createGalleryWorld,
  galleryFlora,
  paramSchema,
  type GalleryControls
} from '../shared/gallery-scene'

// threejs-worldgen gallery in React Three Fiber: the asset gallery of gallery.ts (gallery-scene.ts) on <DemoWorld>.
// Every registered asset in a fuzzy-searchable list; click the ground (or sea) to place the selected one, "spawn"
// scatters the matches, F / O focus an asset or step back. The selected asset's JSON parameters are leva controls,
// and the flora around the exhibits is a <Forest> and a <Grass>.
const url = new URLSearchParams(location.search)
const seed = Number(url.get('seed') ?? 7)
const { world, surfaceHeight, position, target } = createGalleryWorld(seed)
const demoLoader = getDemoLoader()
const exhibitsTask = demoLoader.task('exhibits', 30, 'Waiting for world to place exhibits…')
const floraTask = demoLoader.task('flora', 25, 'Preparing surrounding flora…')

/** The selected asset's parameters as leva controls, written into `gallery.overrides` for the next placement. */
function AssetParams({ gallery, asset }: { gallery: Gallery; asset: AssetDef }) {
  Object.assign(gallery.overrides, useOptions(`${asset.name} parameters`, defaults(asset), paramSchema(asset)))
  return null
}

/** Coastal Plains & Utah flora and ambient grass, kept off the exhibits' footprints. */
function Flora({ gallery }: { gallery: Gallery }) {
  const env = useDemoWorld()
  const flora = useMemo(() => galleryFlora(gallery), [gallery])
  const [scatter, setScatter] = useState<ScatterImpl | null>(null)
  const [grass, setGrass] = useState<GrassImpl | null>(null)
  useEffect(() => {
    if (!scatter || !grass) return
    exposeScatterForDebug(scatter)
    floraTask.done('Gallery ready')
    gallery.refreshFloraMask = () => {
      scatter.regenerate()
      scatter.update(24)
      grass.setTerrain(flora.grassTerrain)
      grass.update(24)
    }
    return () => {
      gallery.refreshFloraMask = null
    }
  }, [gallery, flora, scatter, grass])
  const frame = world.frame
  return (
    <>
      <Forest
        ref={setScatter}
        {...GALLERY_VEGETATION}
        {...GALLERY_SCATTER}
        seed={seed}
        impostors={url.get('impostors') !== '0'}
        density={flora.density}
        frame={frame}
        origin={frame.origin}
        terrain={world.height}
      />
      <Grass
        ref={setGrass}
        {...GALLERY_GRASS}
        frame={frame}
        origin={frame.origin}
        terrain={flora.grassTerrain}
        sun={env?.sky?.sun ?? null}
        density={flora.grassDensity}
        sampleColor={flora.sampleColor}
      />
    </>
  )
}

function GalleryScene() {
  const env = useDemoWorld()
  const controls = useThree((s) => s.controls) as unknown as GalleryControls | null
  const gl = useThree((s) => s.gl)
  const [gallery, setGallery] = useState<Gallery | null>(null)
  const [started, setStarted] = useState(false)
  const [selection, setSelection] = useState<{ asset: AssetDef; n: number } | null>(null)

  useEffect(() => {
    if (!env || !controls) return
    let cancelled = false
    const g = new Gallery(env, controls, seed, surfaceHeight, exhibitsTask)
    // A new key per selection: reselecting an asset resets its controls to the defaults, as in gallery.ts.
    g.onSelect = (asset) => setSelection((s) => ({ asset, n: (s?.n ?? 0) + 1 }))
    const unbind = bindGalleryPanel(g)
    const detach = g.attachPointer(gl.domElement)
    setGallery(g)
    Object.assign(window, {
      env,
      world,
      scene: env.scene,
      camera: env.camera,
      controls,
      gallery: g,
      registry: g.registry,
      placed: g.placed,
      entries: g.entries,
      focusAsset: (...args: Parameters<Gallery['focusAsset']>) => g.focusAsset(...args),
      frameOverview: (instant?: boolean) => g.frameOverview(instant)
    })
    void g.start(url.get('focus')).then(() => !cancelled && setStarted(true))
    return () => {
      cancelled = true
      unbind()
      detach()
      g.clear()
      setGallery(null)
      setStarted(false)
      setSelection(null)
    }
  }, [env, controls, gl])

  // Before <DemoWorld>'s update, which follows the orbit target with the sky and sun.
  useFrame((_, delta) => gallery?.tick(Math.min(0.1, delta), false), -1)

  if (!gallery) return null
  return (
    <>
      {selection && Object.keys(selection.asset.params).length > 0 && (
        <AssetParams key={selection.n} gallery={gallery} asset={selection.asset} />
      )}
      {started && <Flora gallery={gallery} />}
    </>
  )
}

function Scene() {
  return (
    <>
      <DemoWorld
        omit={GALLERY_OMIT}
        world={world}
        seed={seed}
        clearRadius={130}
        terrainWarmupMs={250}
        terrain={GALLERY_TERRAIN}
        sky={GALLERY_SKY}
        sunElevation={GALLERY_SKY.elevation}
        sunAzimuth={GALLERY_SKY.azimuth}
        extent={GALLERY_SKY.shadowRange}
        water={GALLERY_WATER}
        exposure={1.0}
      >
        <GalleryScene />
      </DemoWorld>
      <OrbitControls makeDefault enableDamping minDistance={0.8} maxDistance={350_000} target={target} />
    </>
  )
}

mount(
  <Scene />,
  { fov: 50, near: 0.25, far: 350_000, position },
  { toneMapping: THREE.AgXToneMapping, toneMappingExposure: 1.0 }
)
