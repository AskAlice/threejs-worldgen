# threejs-ragdoll

Powered ragdolls for three.js. A humanoid of 15 capsules (pelvis, two spine segments, neck, head, upper arms, forearms
with hands, thighs, shins, feet) on 14 joints with anatomical swing-twist cones and hinges. Every joint has a motor
that chases a target pose. `strength` decides how much of that pose it reaches against gravity, contacts and its own
torque limit: 0 is a limp ragdoll, 1 plays the pose through physics, and anything between gives in part of the way. A
blocked motor keeps pushing on what blocks it instead of passing through. The solver is a small deterministic XPBD
(extended position-based dynamics) rigid-body solver with no dependencies beyond three.js, stepped at a fixed rate on
the CPU and drawn in one `BatchedMesh` draw call.

**[Live sandbox](https://askalice.github.io/threejs-worldgen/demo/ragdoll/vanilla/ragdoll.html)** ·
**[React Three Fiber sandbox](https://askalice.github.io/threejs-worldgen/demo/ragdoll/react/ragdoll-r3f.html)** ·
**[API docs](https://askalice.github.io/threejs-worldgen/docs/modules/threejs-ragdoll.html)**

```bash
npm i threejs-ragdoll three
```

## three.js

```ts
import { Quaternion, Vector3 } from 'three/webgpu'
import { Ragdoll, poseFromAngles } from 'threejs-ragdoll'

const ragdoll = new Ragdoll({ strength: 0.6 }, { terrain: heightFn }) // or a terrain mesh, baked once
scene.add(ragdoll.object)

// Drop it from 3 m, tumbling, curled up: knees and hips bent, arms over the head.
const tuck = poseFromAngles(ragdoll.sim.desc, {
  leftHip: [-95, 0, 0], rightHip: [-95, 0, 0], leftKnee: [120, 0, 0], rightKnee: [120, 0, 0],
  leftShoulder: [-70, 20, 0], rightShoulder: [-70, 20, 0], leftElbow: [-130, 0, 0], rightElbow: [-130, 0, 0]
})
ragdoll.setTarget(tuck)
ragdoll.setStrength('brace') // a strength curve from now: 0.3, rising to 0.8 within 0.15 s
ragdoll.place(new Vector3(0, 3, 0), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 1.2), tuck)

renderer.setAnimationLoop(() => {
  ragdoll.update(clock.getDelta()) // fixed physics steps, then the capsules move
  renderer.render(scene, camera)
})

ragdoll.applyImpulse('chest', new Vector3(0, 60, 160), chestPosition) // hit it
ragdoll.set({ strength: 0, limitScale: 0.5 }) // every option is live; height and mass rebuild it where it lies
```

## React Three Fiber

```tsx
import { Ragdoll, type RagdollImpl } from 'threejs-ragdoll/react'

<Ragdoll ref={setRagdoll} terrain={heightFn} strength={0.4} target={tuck} />
```

`terrain` takes a mesh, a ref to one or an `(x, z) => y` function. `react` and `@react-three/fiber` are optional peer
dependencies; the core never imports them.

## What's in the box

| Export | What it does |
|---|---|
| `Ragdoll` | The humanoid you add to a scene: `set`/`reset`, `setTarget`, `setStrength`, `place`, `applyImpulse`, `update(dt)`, `dispose`. Its `sim` is the physics |
| `RagdollSim` | The solver on any body/joint description: `step(dt)`, `place`, `setTarget`, `setStrength` (all or some bodies), `applyImpulse`, `readPose`, `jointRotation`, `jointTarget`, `atLimit`, `kineticEnergy`, `settled` |
| `createHumanoid`, `HUMANOID_BODIES`, `HUMANOID_JOINTS` | The humanoid description at any height and mass: segment masses after Winter, AAOS ranges of motion, peak joint torques |
| `createPose`, `poseFromAngles` | Poses: one rotation per body away from the neutral stance, from joint angles in degrees |
| `clampSwingTwist`, `swingTwist`, `jointRotation` | The joint limit maths: swing-twist decomposition, elliptical cones (asymmetric ranges), twist ranges, hinges |
| `STRENGTH_PRESETS`, `sampleCurve` | Strength over time: `limp`, `stunned`, `writhe`, `brace`, `full` |
| `ColliderSet`, `colliderDistance` | Static colliders besides the ground (spheres, capsules, boxes: rocks, trunks, props) in a grid broadphase |
| `RagdollWorld` | Several ragdolls stepped together so they pile up; kinematic members (animated characters) are moving obstacles |
| `ContactEvent`, `GROUND_TAG` | Contact reports per step: body, other tag, impulse vector and size, normal speed, point, normal |

## Options

Every option is plain JSON with a default (`DEFAULT_RAGDOLL`), and every one is live.

| Option | Default | What it does |
|---|---|---|
| `height`, `mass` | 1.75 m, 70 kg | Body size; masses and motor torques scale with them |
| `strength` | 1 | Motor strength, times the strength curve and each joint's share |
| `motorFrequency`, `motorDamping` | 6 Hz, 1 | How fast the motors pull and how well damped, at full strength |
| `maxTorque` | 1 | Scales each joint's peak torque: below 1 gravity wins sooner |
| `limitScale` | 1 | Scales every range of motion: 0 locks every joint |
| `frictionTorque` | 2 N·m | Joint friction while the motors are off |
| `friction`, `groundCell` | 0.8, 0.1 m | Ground friction, and the grid the height function is sampled and remembered on |
| `gravity`, `physicsHz`, `substeps` | −9.81, 60, 10 | The step |
| `selfCollision`, `maxAngularVelocity` | true, 30 rad/s | Limb against limb; a spin cap |
| `contactThreshold` | 2 N·s | How much a touching contact's impulse must grow in one step to report again |
| `debugLimits` | false | Draws a body red while its joint is on a limit |

## Joints and motors

Each joint has a frame: twist about its Y axis (along the bone), swing1 about X (flexion), swing2 about Z (abduction).
Swing is clamped to an ellipse whose centre may sit off zero, so a hip can flex 110° and extend 20°. Twist is clamped
on its own range, and a hinge is a joint with zero-width swing2 and twist. Left limbs mirror right ones, so a
positive swing2 is outward on both sides.

A motor is a compliant angular constraint from the child's current rotation to the target (clamped into the limits).
Its stiffness is `strength · (2π · motorFrequency)² · I`, with `I` the inertia of everything below the joint about it,
so a frequency means the same on a hand as on a leg. Each substep it may push at most the joint's peak torque, so a
weak motor holds part of a pose and a strong one holds all of it.

## Props, trees and other ragdolls

Besides the height function, a ragdoll hits the static colliders of a `ColliderSet` and, in a `RagdollWorld`, other
ragdolls. Colliders are plain JSON; one set serves any number of ragdolls, and its grid keeps a query as cheap among
ten thousand colliders as among ten.

```ts
import { ColliderSet, RagdollWorld } from 'threejs-ragdoll'

const colliders = new ColliderSet()
colliders.add({ shape: 'box', center: [2, 0.5, 0], size: [1, 1, 1], tag: 'crate' })
colliders.add({ shape: 'capsule', a: [-1, 0, 3], b: [-1, 6, 3], radius: 0.3, tag: 'tree' })
const a = new Ragdoll({}, { terrain: heightFn, colliders })
const b = new Ragdoll({}, { terrain: heightFn, colliders })
const world = new RagdollWorld().add(a.sim).add(b.sim) // a and b now pile up instead of passing through

renderer.setAnimationLoop(() => {
  world.step(1 / 60) // a member's update() only draws it
  a.update()
  b.update()
  for (const hit of a.drainContacts()) console.log(hit.body, 'hit', hit.tag, hit.speed, 'm/s', hit.magnitude, 'N·s')
})
```

Each physics step reports one `ContactEvent` per contact a body makes (`ground`, a collider's `tag`, the other
ragdoll's `sim.tag`) and per contact pressed harder by more than `contactThreshold`; a body lying still says nothing.
A `sim.kinematic` member of a world (an animated character, placed every frame) isn't simulated: the others bounce
off it, and it hears what hit it. `threejs-character` turns these events into its `impact` and `contact` triggers.

## For characters and crowds

The ragdoll is built to sit under an animation state machine (`threejs-character`) and a crowd (`threejs-crowd`):

- A pose is a `Float32Array` of one quaternion per body, so an animation clip sampled into poses drives
  `setTarget` every frame, and `readPose` gives the ragdoll's pose back for blending out of it.
- `setStrength` takes a curve over time and an optional body list, so a hit can go limp in one arm, a fall can
  `brace` then go `limp`, and getting up can ramp to `full`.
- `place` puts it anywhere in any pose with a velocity: the switch from an animated character to a ragdoll at the
  moment of impact.
- `settled` says when it has come to rest, `kineticEnergy` how hard it is moving, and `atLimit` which joints are
  stopped.
- `RagdollSim` is deterministic (the same inputs give bit-identical bodies) and takes well under a millisecond per
  60 Hz step on a desktop CPU, so a crowd can afford a few active ragdolls at once.
