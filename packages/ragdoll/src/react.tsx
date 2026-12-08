/**
 * React Three Fiber entry point: `<Ragdoll>`, plus everything from `threejs-ragdoll` (the class is re-exported as
 * `RagdollImpl`).
 *
 * @module threejs-ragdoll/react
 */
import { useEffect, useRef, type Ref } from 'react'
import { useFrame } from '@react-three/fiber'
import { createHeightSampler, type HeightFn, type Terrain } from 'threejs-heightfield'
import { useInstance, useTerrain, type TerrainProp } from 'threejs-heightfield/react'
import type { RagdollOptions } from './options.ts'
import { Ragdoll as RagdollImpl } from './ragdoll.ts'
import type { RagdollPose } from './sim.ts'

export * from './index.ts'
/** The imperative {@link RagdollImpl | Ragdoll} class, renamed because `Ragdoll` is the component here. */
export { Ragdoll as RagdollImpl } from './ragdoll.ts'

/** Props of `<Ragdoll>`: every {@link RagdollOptions} setting plus the ones below. */
export interface RagdollProps extends Partial<RagdollOptions> {
  /** The ground: a mesh, a ref to one, or an `(x, z) => y` height function. Default: flat ground at y = 0. */
  terrain?: TerrainProp
  /** The pose the motors chase (see `RagdollSim.setTarget`); applied when it changes. Default: neutral. */
  target?: RagdollPose | null
  /** Receives the {@link RagdollImpl} instance (to place it, hit it or set strength curves). */
  ref?: Ref<RagdollImpl | null>
}

/**
 * A humanoid ragdoll on the terrain. Props are the full truth (`reset` on every render); a new `terrain` object
 * rebuilds it, and `update()` runs in `useFrame`. Place it and hit it through `ref`.
 *
 * @example
 * ```tsx
 * <Ragdoll ref={setRagdoll} terrain={height} strength={0.4} target={tuck} />
 * ```
 */
export function Ragdoll({ terrain, target, ref, ...options }: RagdollProps): React.JSX.Element | null {
  const ground = useTerrain(terrain)
  const latest = useRef(options)
  latest.current = options
  const ragdoll = useInstance(() => new RagdollImpl(latest.current, { terrain: resolve(ground.source) }), {
    dispose: (r) => r.dispose(),
    reset: (r) => r.reset(latest.current),
    deps: [ground.key],
    ref
  })
  useEffect(() => {
    if (ragdoll && target) ragdoll.setTarget(target)
  }, [ragdoll, target])
  useFrame((_, dt) => ragdoll?.update(dt))
  return ragdoll ? <primitive object={ragdoll.object} /> : null
}

/** A ref to a terrain mesh may fill after the ragdoll mounts: bake it on first use (no ground until then). */
function resolve(source: TerrainProp): Terrain | undefined {
  if (!source || typeof source === 'function' || !('current' in source)) return source
  let height: HeightFn | null = null
  return (x, z) => (height ??= source.current ? createHeightSampler(source.current) : null)?.(x, z) ?? NaN
}
