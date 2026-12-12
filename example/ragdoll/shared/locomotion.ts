import { Vector3 } from 'three/webgpu'
import { WalkCycle } from 'threejs-character'
import type { Ragdoll } from 'threejs-ragdoll'

const cycles = new WeakMap<Ragdoll, WalkCycle>()
const velocity = new Vector3()

/** Blend idle and walking while keeping the feet on the ground and carrying velocity into a fall. */
export function sampleGait(
  ragdoll: Ragdoll,
  x: number,
  z: number,
  distance: number,
  height: (x: number, z: number) => number,
  weight: number,
  speed = 1.3
): void {
  let gait = cycles.get(ragdoll)
  if (!gait || gait.height !== ragdoll.options.height) {
    gait = new WalkCycle(ragdoll.options.height)
    cycles.set(ragdoll, gait)
  }
  const { hips, rotation, pose } = gait.sample(
    x,
    z + distance,
    0,
    distance,
    (0.54 * gait.height) / 1.75,
    height,
    weight
  )
  ragdoll.place(hips, rotation, pose, velocity.set(0, 0, speed))
}
