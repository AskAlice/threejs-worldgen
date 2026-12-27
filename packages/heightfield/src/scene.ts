import type { Object3D } from 'three/webgpu'

type Callback = Object3D['onBeforeRender']

/** Called with `onBeforeRender`'s arguments (the renderer first). */
type Listener = (...args: Parameters<Callback>) => void

interface SceneHook {
  listeners: Set<Listener>
  previous: Callback
  wrapper: Callback
}

/**
 * Where a scene keeps its hook. A global symbol rather than a module-level map, so every copy of this module (two
 * package versions in one bundle) shares one hook per scene instead of each wrapping it in turn.
 */
const HOOK = Symbol.for('threejs-worldgen.sceneHook')

/**
 * Calls `listener` every time `scene` renders outside a shadow pass (with `onBeforeRender`'s arguments, the renderer first), after whatever
 * `scene.onBeforeRender` did before. Returns the unsubscribe function.
 *
 * All subscribers share one wrapper per scene, so they may unsubscribe in any order: one leaving never stops or
 * resurrects another (capturing and restoring `onBeforeRender` per object did both). The scene's own callback comes
 * back when the last subscriber leaves, unless something has wrapped the hook since; then the hook stays, empty.
 */
export function subscribeScene(scene: Object3D, listener: Listener): () => void {
  const host = scene as Object3D & { [HOOK]?: SceneHook }
  let hook = host[HOOK]
  if (!hook) {
    const previous = scene.onBeforeRender
    const listeners = new Set<Listener>()
    const wrapper: Callback = (...args) => {
      // ShadowNode re-enters the scene with its own camera for each light. Keep the original
      // render callback, but only advance streaming and simulation for non-shadow renders.
      const material = (scene as Object3D & { overrideMaterial?: { isShadowPassMaterial?: boolean } | null })
        .overrideMaterial
      const shadow = material?.isShadowPassMaterial === true
      previous.apply(scene, args)
      if (shadow) return
      for (const l of listeners) l(...args)
    }
    hook = { listeners, previous, wrapper }
    host[HOOK] = hook
    scene.onBeforeRender = wrapper
  }
  const own = hook
  own.listeners.add(listener)
  return () => {
    own.listeners.delete(listener)
    if (own.listeners.size || host[HOOK] !== own || scene.onBeforeRender !== own.wrapper) return
    scene.onBeforeRender = own.previous
    delete host[HOOK]
  }
}
