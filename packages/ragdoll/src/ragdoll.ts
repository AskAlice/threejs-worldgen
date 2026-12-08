import {
  BatchedMesh,
  CapsuleGeometry,
  Color,
  Group,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Sphere,
  Vector3
} from 'three/webgpu'
import { createHeightSampler, type Terrain } from 'threejs-heightfield'
import type { ColliderSet } from './colliders.ts'
import type { ContactEvent } from './contacts.ts'
import { createHumanoid } from './humanoid.ts'
import { DEFAULT_RAGDOLL, type RagdollOptions, type StrengthCurve, type StrengthPreset } from './options.ts'
import { RagdollSim, type RagdollPose } from './sim.ts'

/** Inputs of a {@link Ragdoll} that aren't JSON options. */
export interface RagdollDeps {
  /** The ground: a mesh or group (baked once) or an `(x, z) => y` height function. Default: flat ground at y = 0. */
  terrain?: Terrain
  /** Static colliders (props, tree trunks) it hits besides the ground; see {@link RagdollSim.colliders}. */
  colliders?: ColliderSet | null
}

// Crash-test dummy colours: torso, head and limbs a shade apart so the joints read.
const SKIN: Record<string, string> = {
  hips: '#c9a27e',
  spine: '#d6b08a',
  chest: '#d6b08a',
  neck: '#e0bd98',
  head: '#e8c7a2'
}
const LIMB = '#b88f6c'
const LIMIT = new Color('#e5484d')
const _m = new Matrix4()
const _s = new Vector3(1, 1, 1)
const _c = new Color()

/**
 * A humanoid ragdoll you add to a scene: 15 capsules on anatomical swing-twist and hinge joints whose motors chase a
 * target pose ({@link Ragdoll.setTarget}). `strength` decides how much of the pose it reaches against gravity and
 * contacts, from limp (0) to playing it through physics (1). Drawn in one `BatchedMesh` draw call; the physics is a
 * {@link RagdollSim} stepped at a fixed rate in `update()`.
 *
 * @example
 * ```ts
 * const ragdoll = new Ragdoll({ strength: 0.4 }, { terrain: heightFn })
 * scene.add(ragdoll.object)
 * ragdoll.place(new Vector3(0, 3, 0), new Quaternion())
 * ragdoll.setTarget(poseFromAngles(ragdoll.sim.desc, { leftKnee: [90, 0, 0], rightKnee: [90, 0, 0] }))
 * renderer.setAnimationLoop(() => { ragdoll.update(clock.getDelta()); renderer.render(scene, camera) })
 * ```
 */
export class Ragdoll {
  /** Add this to the scene; its child mesh is rebuilt when `height` or `mass` changes. */
  readonly object = new Group()
  /** Current settings. Change them with {@link Ragdoll.set} or {@link Ragdoll.reset}. */
  readonly options: RagdollOptions
  /** The physics. Replaced (keeping position, pose, velocity-free) when `height` or `mass` changes. */
  sim: RagdollSim
  private readonly material = new MeshStandardNodeMaterial({ roughness: 0.62, metalness: 0 })
  private readonly height
  private readonly colliders: ColliderSet | null
  private mesh: BatchedMesh | null = null
  private geometries: CapsuleGeometry[] = []
  /** Per body: the joint to its parent (−1 for the root), and whether it is drawn red now. */
  private jointOf: number[] = []
  private red: boolean[] = []
  private target: RagdollPose | null = null
  private strength: [number | StrengthCurve | StrengthPreset, readonly string[] | undefined][] = []
  private accumulator = 0

  /**
   * @param input Settings; anything left out uses {@link DEFAULT_RAGDOLL}.
   * @param deps The ground.
   */
  constructor(input: Partial<RagdollOptions> = {}, deps: RagdollDeps = {}) {
    this.options = { ...DEFAULT_RAGDOLL, ...input }
    this.height = createHeightSampler(deps.terrain)
    this.colliders = deps.colliders ?? null
    this.object.name = 'Ragdoll'
    this.sim = this.build()
  }

  private build(): RagdollSim {
    const { height, mass } = this.options
    const sim = new RagdollSim(createHumanoid({ height, mass }), this.options, this.height)
    sim.colliders = this.colliders
    this.disposeMesh()
    this.geometries = sim.bodies.map((b) => new CapsuleGeometry(b.radius, 2 * b.halfHeight, 6, 16))
    const vertices = this.geometries.reduce((n, g) => n + g.attributes.position.count, 0)
    const indices = this.geometries.reduce((n, g) => n + (g.index?.count ?? 0), 0)
    const mesh = new BatchedMesh(sim.bodies.length, vertices, indices, this.material)
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.boundingSphere = new Sphere() // moved with the ragdoll in sync()
    this.geometries.forEach((g, i) => {
      mesh.addInstance(mesh.addGeometry(g))
      mesh.setColorAt(i, _c.set(SKIN[sim.bodies[i].name] ?? LIMB))
    })
    this.jointOf = sim.bodies.map((_, i) => sim.desc.joints.findIndex((j) => j.child === i))
    this.red = sim.bodies.map(() => false)
    this.mesh = mesh
    this.object.add(mesh)
    return sim
  }

  private disposeMesh() {
    if (!this.mesh) return
    this.object.remove(this.mesh)
    this.mesh.dispose()
    for (const g of this.geometries) g.dispose()
    this.mesh = null
  }

  /** Changes some settings. `height` and `mass` rebuild the bodies where the ragdoll is, in its current pose. */
  set(input: Partial<RagdollOptions>): this {
    const rebuild =
      (input.height !== undefined && input.height !== this.options.height) ||
      (input.mass !== undefined && input.mass !== this.options.mass)
    Object.assign(this.options, input)
    if (!rebuild) {
      this.sim.set(input)
      return this
    }
    const old = this.sim
    const pose = old.readPose()
    const position = old.bodies[0].position.clone()
    this.sim = this.build()
    this.sim.tag = old.tag
    this.sim.kinematic = old.kinematic
    old.world?.replace(old, this.sim)
    // readPose holds each body's world rotation away from neutral, so it goes back with no extra root rotation.
    this.sim.place(position, new Quaternion(), pose)
    this.sim.time = old.time
    if (this.target) this.sim.setTarget(this.target)
    for (const [curve, bodies] of this.strength) this.sim.setStrength(curve, bodies)
    return this
  }

  /** Sets every setting: the ones left out go back to {@link DEFAULT_RAGDOLL}. */
  reset(input: Partial<RagdollOptions> = {}): this {
    return this.set({ ...DEFAULT_RAGDOLL, ...input })
  }

  /** The pose the motors chase; see {@link RagdollSim.setTarget}. Kept across rebuilds. */
  setTarget(pose: RagdollPose): this {
    this.target = pose.slice()
    this.sim.setTarget(pose)
    return this
  }

  /** A strength curve, constant or preset from now on, for some bodies or all; see {@link RagdollSim.setStrength}. */
  setStrength(curve: number | StrengthCurve | StrengthPreset, bodies?: readonly string[]): this {
    if (!bodies) this.strength.length = 0
    this.strength.push([curve, bodies])
    this.sim.setStrength(curve, bodies)
    return this
  }

  /** Moves the ragdoll; see {@link RagdollSim.place}. */
  place(position: Vector3, quaternion: Quaternion, pose?: RagdollPose, velocity?: Vector3): this {
    this.sim.place(position, quaternion, pose, velocity)
    this.accumulator = 0
    this.sync()
    return this
  }

  /** Hits a body; see {@link RagdollSim.applyImpulse}. */
  applyImpulse(body: number | string, impulse: Vector3, point: Vector3): this {
    this.sim.applyImpulse(body, impulse, point)
    return this
  }

  /** Takes the contact events of its body since the last call; see {@link RagdollSim.drainContacts}. */
  drainContacts(): readonly ContactEvent[] {
    return this.sim.drainContacts()
  }

  /**
   * Advances the physics by `dt` seconds in fixed steps of `1 / physicsHz` (at most four per call, so a long frame
   * plays slower instead of piling up work), then moves the capsules. In a {@link RagdollWorld} the world steps the
   * physics, and this only moves the capsules.
   */
  update(dt = 1 / 60): void {
    if (this.sim.world) {
      this.sync()
      return
    }
    const step = 1 / Math.max(1, this.options.physicsHz)
    this.accumulator = Math.min(this.accumulator + Math.max(0, dt), 4 * step)
    while (this.accumulator >= step) {
      this.sim.step(step)
      this.accumulator -= step
    }
    this.sync()
  }

  private sync() {
    const mesh = this.mesh!
    const { bodies } = this.sim
    bodies.forEach((b, i) => {
      mesh.setMatrixAt(i, _m.compose(b.position, b.quaternion, _s))
      const red = this.options.debugLimits && this.jointOf[i] >= 0 && this.sim.atLimit(this.jointOf[i])
      if (red !== this.red[i]) mesh.setColorAt(i, red ? LIMIT : _c.set(SKIN[b.name] ?? LIMB))
      this.red[i] = red
    })
    mesh.boundingSphere!.center.copy(bodies[0].position)
    mesh.boundingSphere!.radius = this.options.height * 1.2
  }

  /** Frees the GPU resources. */
  dispose(): void {
    this.disposeMesh()
    this.material.dispose()
  }
}
