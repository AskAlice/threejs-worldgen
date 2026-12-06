import {
  AdditiveBlending,
  DoubleSide,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  type Node,
  type NodeMaterial
} from 'three/webgpu'
import {
  abs,
  attribute,
  cos,
  float,
  mix,
  mx_noise_float,
  normalGeometry,
  positionGeometry,
  positionLocal,
  smoothstep,
  time,
  uniform,
  uv,
  vec2,
  vec3
} from 'three/tsl'
import { applyMaterialStatesTo, type StateLook } from 'threejs-weathering'

/** Creates the live uniforms shared by a fleet's vehicle material (exported so the type is documented). */
export function createVehicleUniforms() {
  return {
    /** Headlights and lit windows, 0…1. */
    lights: uniform(0),
    /** Dent depth at full damage, metres. */
    crumple: uniform(0.12)
  }
}

/** Uniforms of a vehicle material. */
export type VehicleUniforms = ReturnType<typeof createVehicleUniforms>

/**
 * Deforms vertices in the mesh's own space, before instancing (a material's `positionNode` runs after
 * the instance transform and would replace it, so instanced meshes deform here instead).
 */
export function deformBeforeInstancing<M extends NodeMaterial>(material: M, deformed: Node): M {
  const setup = material.setupPosition.bind(material)
  material.setupPosition = (builder) => {
    positionLocal.assign(deformed)
    return setup(builder)
  }
  return material
}

/**
 * The one material every vehicle part shares. Per vertex: `color` (own colour) and `vstyle` (paint,
 * glow, finish). Per instance: `vehicleLook` (tint rgb, heat) and `vehicleStates` (wetness, snow, burn,
 * damage, from threejs-weathering's `InstanceStates`). The tint goes in through `colorNode`, before the
 * weathering states, so snow stays white and ash stays grey on any paint. Painted surfaces are metallic
 * paint under a clear coat (lost under snow, ash and heavy damage); finishes give glass, chrome, brushed
 * stainless steel (anisotropic, brushed along the vehicle) and rubber. Damage also dents the body.
 */
export function createVehicleMaterial(u: VehicleUniforms, look?: StateLook): MeshPhysicalNodeMaterial {
  const m = new MeshPhysicalNodeMaterial()
  const color = attribute('color', 'vec3') as any
  const style = attribute('vstyle', 'vec3') as any
  const tint = attribute('vehicleLook', 'vec4') as any
  const st = attribute('vehicleStates', 'vec4') as any
  const finish = (k: number): any => smoothstep(0.5, 0, abs(style.z.sub(k)))
  const glass = finish(1),
    chrome = finish(2),
    brushed = finish(3),
    rubber = finish(4)
  const painted = style.x
  m.colorNode = mix(color, tint.xyz, painted)
  let rough: any = mix(float(0.7), float(0.42), painted)
  rough = mix(rough, float(0.04), glass)
  rough = mix(rough, float(0.12), chrome)
  rough = mix(rough, float(0.3), brushed)
  m.roughnessNode = mix(rough, float(0.92), rubber)
  m.metalnessNode = painted.mul(0.45).add(chrome).add(brushed).clamp(0, 1)
  // Clear coat and brushing go under snow (on up-facing surfaces), ash and heavy damage.
  const covered = smoothstep(0.1, 0.6, normalGeometry.y)
    .mul(st.y)
    .oneMinus()
    .mul(st.z.oneMinus())
    .mul(st.w.mul(0.6).oneMinus())
  m.clearcoatNode = painted.mul(covered)
  m.clearcoatRoughnessNode = float(0.035).add(st.w.mul(0.3))
  m.anisotropyNode = vec2(brushed.mul(0.8).mul(covered), 0)
  m.emissiveNode = color.mul(style.y).mul(u.lights).mul(4)
  const dent = mx_noise_float(positionGeometry.mul(1.3)).mul(0.5).add(0.5).mul(st.w).mul(u.crumple)
  deformBeforeInstancing(m, positionGeometry.sub(normalGeometry.mul(dent)))
  applyMaterialStatesTo(
    m,
    { wetness: st.x, snow: st.y, burn: st.z, damage: st.w, heat: tint.w.mul(0.35) },
    { look, position: positionGeometry, puddles: false }
  )
  return m
}

/**
 * Flames, rocket plumes and afterburners: additive cones (`fxLook` per instance = colour × intensity,
 * seed) flickering with noise, bright at the nozzle and fading to the tip.
 */
export function createFxMaterial(): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide
  })
  const fx = attribute('fxLook', 'vec4') as any
  const v = uv().y // 0 at the nozzle, 1 at the tip
  const n = mx_noise_float(vec3(uv().x.mul(6), v.mul(5).sub(time.mul(9)), fx.w.mul(17)))
    .mul(0.5)
    .add(0.5)
  const core = smoothstep(0.35, 0, v)
  m.colorNode = mix(fx.xyz, vec3(1, 0.95, 0.85), core.mul(0.7)).mul(n.mul(0.8).add(0.4))
  m.opacityNode = v.oneMinus().pow(1.4).mul(n.mul(0.6).add(0.4))
  return m
}

/**
 * Foam wakes behind boats: multi-octave Kelvin crest froth with divergent V-arms, feather wavelets,
 * and turbulent prop-wash, fading astern (`wakeLook` = strength, seed).
 */
export function createWakeMaterial(): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  })
  const w = attribute('wakeLook', 'vec4') as any
  const p = uv()
  const x = abs(p.x.sub(0.5).mul(2))
  // Kelvin outer V-arms (~19.5 deg wedge) + inner cusp arm + divergent wavelets inside the wedge.
  const outerTrack = p.y.mul(0.8).add(0.07)
  const armOuter = smoothstep(0.14, 0, abs(x.sub(outerTrack)))
  const armInner = smoothstep(0.12, 0, abs(x.sub(p.y.mul(0.46).add(0.04)))).mul(0.6)
  const inWedge = smoothstep(outerTrack.add(0.06), outerTrack.sub(0.14), x)
  const wavelets = cos(p.y.mul(28).sub(x.mul(10)).sub(time.mul(2.8)))
    .mul(0.5)
    .add(0.5)
    .mul(inWedge)
    .mul(smoothstep(0.85, 0.1, p.y))
  const centre = smoothstep(0.36, 0, x).mul(smoothstep(0.7, 0, p.y))
  const boil = smoothstep(0.18, 0, x).mul(smoothstep(0.38, 0, p.y))

  // Three-octave Kelvin crest froth.
  const n1 = mx_noise_float(vec3(p.x.mul(7), p.y.mul(11).sub(time.mul(1.1)), w.y))
    .mul(0.5)
    .add(0.5)
  const n2 = mx_noise_float(vec3(p.x.mul(18), p.y.mul(26).sub(time.mul(2.1)), w.y.add(7.1)))
    .mul(0.5)
    .add(0.5)
  const n3 = mx_noise_float(vec3(p.x.mul(40), p.y.mul(56).sub(time.mul(3.4)), w.y.add(17.3)))
    .mul(0.5)
    .add(0.5)
  const froth = n1.mul(0.5).add(n2.mul(0.32)).add(n3.mul(0.18))
  const crestPeaks = smoothstep(0.42, 0.82, n2.mul(0.55).add(n3.mul(0.45)))

  const baseShape = armOuter.mul(0.82).add(armInner).add(centre.mul(0.85)).add(wavelets.mul(0.22))
  const foam = baseShape
    .mul(froth.mul(0.7).add(0.32))
    .add(armOuter.mul(crestPeaks).mul(0.55))
    .add(boil.mul(crestPeaks).mul(0.45))
  const edgeFade = smoothstep(1.0, 0.84, x).mul(p.y.oneMinus().pow(1.6))

  m.colorNode = mix(vec3(0.58, 0.78, 0.88), vec3(0.96, 0.98, 1), foam.clamp(0, 1))
  m.opacityNode = foam.mul(edgeFade).mul(w.x).clamp(0, 1)
  return m
}

/**
 * Road-projected night headlight beams & taillight bounce pools (`beamLook` = rgb tint, mode:
 * >0.5 twin car/truck headlights, 0.15..0.5 single bicycle beam, <0.15 twin rear taillight bounce),
 * scaled smoothly by `u.lights`.
 */
export function createLightPoolMaterial(u: VehicleUniforms): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  })
  const beam = attribute('beamLook', 'vec4') as any
  const p = uv()
  const sx = p.x.sub(0.5).mul(2)
  const ax = abs(sx)
  const d = p.y // 0 at bumper, 1 at far reach

  // Twin forward headlight beams + warm foreground pool.
  const cx = mix(float(0.28), float(0.2), d)
  const hw = mix(float(0.12), float(0.48), d)
  const left = smoothstep(1.0, 0.08, abs(sx.add(cx)).div(hw))
  const right = smoothstep(1.0, 0.08, abs(sx.sub(cx)).div(hw))
  const fore = smoothstep(0.32, 0, d)
    .mul(smoothstep(0.82, 0.1, ax))
    .mul(0.45)
  const twinBeam = left
    .add(right)
    .add(fore)
    .clamp(0, 1.15)
    .mul(smoothstep(0, 0.04, d))
    .mul(d.oneMinus().pow(1.65))

  // Single bicycle beam.
  const singleHw = mix(float(0.16), float(0.55), d)
  const singleBeam = smoothstep(1.0, 0.08, ax.div(singleHw))
    .mul(smoothstep(0, 0.04, d))
    .mul(d.oneMinus().pow(1.75))
    .mul(0.85)

  // Rear taillight bounce pools.
  const tailHw = mix(float(0.16), float(0.46), d)
  const tailL = smoothstep(1.0, 0.1, abs(sx.add(0.32)).div(tailHw))
  const tailR = smoothstep(1.0, 0.1, abs(sx.sub(0.32)).div(tailHw))
  const tailPool = tailL
    .add(tailR)
    .clamp(0, 1)
    .mul(smoothstep(0, 0.05, d))
    .mul(d.oneMinus().pow(2.1))
    .mul(0.75)

  const isTwin = smoothstep(0.5, 0.8, beam.w)
  const isSingle = smoothstep(0.15, 0.25, beam.w).mul(smoothstep(0.8, 0.5, beam.w))
  const isTail = smoothstep(0.15, 0.02, beam.w)
  const edge = smoothstep(1.0, 0.85, ax)
  const intensity = twinBeam
    .mul(isTwin)
    .add(singleBeam.mul(isSingle))
    .add(tailPool.mul(isTail))
    .mul(edge)
    .mul(u.lights)
    .clamp(0, 1)

  m.colorNode = beam.xyz
  m.opacityNode = intensity
  return m
}
