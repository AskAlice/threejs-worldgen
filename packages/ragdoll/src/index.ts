/**
 * Physical ragdolls for three.js: capsule bodies on anatomical swing-twist and hinge joints, with motors that drive
 * them toward a target pose. Motor strength decides whether a body hangs limp, reaches part of the way, or plays the
 * pose through gravity, and a blocked motor still presses against the ground instead of passing through it.
 *
 * @module threejs-ragdoll
 */
export { clampSwingTwist, jointRotation, swingTwist, type JointLimits } from './joint.ts'
export {
  DEFAULT_RAGDOLL,
  STRENGTH_PRESETS,
  sampleCurve,
  type RagdollOptions,
  type StrengthCurve,
  type StrengthPreset
} from './options.ts'
export {
  ColliderSet,
  colliderDistance,
  segmentParam,
  type BoxCollider,
  type CapsuleCollider,
  type Collider,
  type ColliderSetOptions,
  type SphereCollider,
  type Vec3
} from './colliders.ts'
export type { ContactEvent } from './contacts.ts'
export { RagdollWorld } from './world.ts'
export {
  GROUND_TAG,
  RagdollBody,
  RagdollSim,
  type BodyDesc,
  type JointDesc,
  type RagdollDesc,
  type RagdollPose
} from './sim.ts'
export {
  HUMANOID_BODIES,
  HUMANOID_JOINTS,
  createHumanoid,
  createPose,
  poseFromAngles,
  type HumanoidBody,
  type HumanoidJoint
} from './humanoid.ts'
export { Ragdoll, type RagdollDeps } from './ragdoll.ts'
