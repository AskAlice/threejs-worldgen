# 81: threejs-character: retargeting, partial ragdoll, foot IK and effector layers

**Status:** needs-triage

**Blocked by:** None for retargeting, foot IK and effectors. Partial ragdoll needs a per-body kinematic mode in
`threejs-ragdoll`; contact-driven triggers need common 77's contact reports.

Common 17 shipped `threejs-character`: a state machine with blend trees and synced crossfades, JSON triggers and
actions, and full-body ragdoll knock-downs that get up again. Clips are procedural joint angles that drive the 15
ragdoll capsules. This ticket holds the rest of the CHARACTERS.md list.

- [ ] Mixamo/glTF bone map and retargeting: a skinned skeleton follows the ragdoll pose, and glTF clips become `Clip`s
- [ ] Partial ragdoll and hit reactions: some bodies simulated, the rest animated (one arm limp while the legs run).
      Needs a kinematic-per-body mode in `RagdollSim` (`place`/`setTarget` today move every body)
- [ ] Foot IK on the `HeightFn` terrain: feet planted on slopes and steps while animated
- [ ] MoGraph-style effector layers in `threejs-character` (no separate package)
- [ ] `TriggerContext.hits` fed from the solver: per-step contact events `{ body, tag of the other collider, impulse
      (vector and magnitude), relative normal speed, point }` drained by `Character.step`, beside `hit()` (common 77)
- [ ] Balance-lost trigger (centre of mass leaving the support polygon) and inertialized transitions
- [ ] Interpolate the drawn pose between fixed steps for displays above 60 Hz

## Comments
