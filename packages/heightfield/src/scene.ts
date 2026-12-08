import type { Object3D } from 'three/webgpu'

type Callback = Object3D['onBeforeRender']

interface SceneHook {
  listeners: Set<() => void>
  previous: Callback
  wrapper: Callback
}

/**
 * Where a scene keeps its hook. A global symbol rather than a module-level map, so every copy of this module (two
 * package versions in one bundle) shares one hook per scene instead of each wrapping it in turn.
 */
const HOOK = Symbol.for('threejs-worldgen.sceneHook')

/**
 * Calls `listener` every time `scene` renders, after whatever `scene.onBeforeRender` did before. Returns the
 * unsubscribe function.
 *
 * All subscribers share one wrapper per scene, so they may unsubscribe in any order: one leaving never stops or
 * resurrects another (capturing and restoring `onBeforeRender` per object did both). The scene's own callback comes
 * back when the last subscriber leaves, unless something has wrapped the hook since; then the hook stays, empty.
 */
export function subscribeScene(scene: Object3D, listener: () => void): () => void {
  const host = scene as Object3D & { [HOOK]?: SceneHook }
  let hook = host[HOOK]
  if (!hook) {
    const previous = scene.onBeforeRender
    const listeners = new Set<() => void>()
    const wrapper: Callback = (...args) => {
      previous.apply(scene, args)
      for (const l of listeners) l()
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
