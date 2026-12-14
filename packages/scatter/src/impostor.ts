import {
  Box3,
  Color,
  CustomBlending,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  NearestFilter,
  NoBlending,
  NoColorSpace,
  NormalBlending,
  type NodeMaterial,
  OneFactor,
  OrthographicCamera,
  PlaneGeometry,
  RenderTarget,
  RGBAFormat,
  Scene,
  Sphere,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
  Vector3,
  ZeroFactor,
  type BufferGeometry,
  type Material,
  type Node,
  type Object3D,
  type Renderer,
  type Texture,
  type UniformNode
} from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  cos,
  cross,
  diffuseColor,
  dot,
  float,
  floor,
  Fn,
  fwidth,
  If,
  int,
  log2,
  Loop,
  max,
  min,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalize,
  normalWorld,
  positionGeometry,
  select,
  sin,
  step,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl'
import { scatterFadeMask } from './nodes.ts'
import { frameDirection } from './octahedral.ts'

/** How an impostor is baked and drawn. */
export interface ImpostorOptions {
  /**
   * `'octahedral'`: `frames × frames` views over the (hemi)sphere; the quad shows whichever view is closest to the
   * camera direction, so the object turns correctly as you walk around it.
   * `'billboard'`: one side view on a quad that turns around the vertical axis. Cheaper to bake, 4× less memory per
   * view, fine for symmetric objects far away.
   */
  mode: 'octahedral' | 'billboard'
  /** Views per atlas side (octahedral mode). 8 = 64 views. */
  frames: number
  /** Atlas width and height in pixels. Each view gets `size / frames` pixels. */
  size: number
  /** Only bake views from above the horizon (better resolution for things seen from the ground). */
  hemisphere: boolean
  /**
   * Coverage cutoff of the atlas where it is drawn about 1:1 or magnified: an anti-aliased edge at this alpha. Once
   * the atlas is minified, its mipmapped alpha is drawn as coverage instead (alpha-to-coverage, no alpha test).
   */
  alphaTest: number
}

/** Result of {@link bakeImpostor}: an atlas plus a material and quad ready to be a `ScatterLayer.impostor`. */
export interface Impostor {
  /** Colour atlas (alpha = coverage). */
  texture: Texture
  /**
   * Surface atlas: R, G = the object-space normal octahedral-encoded, B = roughness, alpha = the bake's `mask`, used
   * to light the impostor like the mesh.
   */
  normalTexture: Texture
  /**
   * TSL nodes of the impostor's surface, for re-shading `material` (e.g. weather, the way the mesh materials apply
   * it): set `material.colorNode` / `roughnessNode` from them. The default is `colorNode = vec4(color, alpha)`.
   */
  surface: ImpostorSurface
  /** Camera-facing, lit, alpha-tested material. Reads the `scatterPosition` / `scatterParams` instance attributes. Disposing it also frees both atlases. */
  material: MeshStandardNodeMaterial
  /** A unit quad (x, y in -1..1); the material places and turns it. */
  geometry: BufferGeometry
  /** Object-space bounding sphere the views were framed on. */
  bounds: Sphere
  /** Options used for the bake. */
  options: ImpostorOptions
  /** Frees the atlases, material and quad. */
  dispose(): void
}

/** See {@link Impostor.surface}. */
export interface ImpostorSurface {
  /** Baked base colour × the instance's brightness tint (`scatterParams.y`). */
  color: Node<'vec3'>
  /** Coverage, 0..1: the baked alpha cut at `options.alphaTest` near 1:1, its mipmapped mean once minified. */
  alpha: Node<'float'>
  /**
   * Normal of the surface pixel shown (the mesh's `normalWorld` at that pixel, turned by the instance's
   * `scatterParams.x` yaw), in the impostor mesh's local space: world space unless the Scatter has a `frame` (then up
   * is the frame's up). It does not change with the view, so weather driven by it (snow on upward faces) is the
   * same at every view and matches the mesh levels.
   */
  normal: Node<'vec3'>
  /** Baked roughness of that pixel (its material's `roughnessNode`, else `roughness`), so the far level keeps the PBR look. */
  roughness: Node<'float'>
  /** The bake's `mask` value at this pixel (0..1, 8 bits; 1 where no mask was given). */
  mask: Node<'float'>
}

/** Defaults of {@link ImpostorOptions}. */
export const DEFAULT_IMPOSTOR: ImpostorOptions = {
  mode: 'octahedral',
  frames: 8,
  size: 1024,
  hemisphere: true,
  alphaTest: 0.5
}

/**
 * Renders `object` from many directions into a texture atlas and returns a material + quad that draw it as a
 * camera-facing impostor, the far level of detail of a scatter layer.
 *
 * Each view is unlit: one pass captures each material's base colour (after its alpha test), a second its surface
 * (normal, roughness, mask), so the impostor is lit live by the scene's lights and keeps the mesh's PBR response.
 * Materials keep their vertex displacement (`positionNode`), so wind is frozen at bake time; set wind to 0 while
 * baking if that matters.
 *
 * The object is baked in its own local space (its position, rotation and scale are ignored). To bake only once the
 * impostor is first drawn, and keep bakes between visits, see `createLazyImpostor`.
 *
 * @param renderer An initialised `WebGPURenderer` (`three/webgpu`).
 * @param mask Optional 0..1 float (node) per source material, baked with the normals and read back as
 *   `surface.mask`, e.g. which pixels are foliage, so a re-shaded impostor can treat them differently.
 */
export async function bakeImpostor(
  renderer: Renderer,
  object: Object3D,
  options: Partial<ImpostorOptions> = {},
  mask?: (source: Material) => Node<'float'> | number
): Promise<Impostor> {
  const shell = createImpostorShell(impostorBounds(object), options)
  const views = await renderViews(renderer, object, shell, mask)
  try {
    await dilateImpostorViews(renderer, views, shell)
  } finally {
    views.dispose()
  }
  return shell.impostor
}

/** Bounding sphere of `object` in its own local space (its transform ignored), which a bake frames its views on. */
export function impostorBounds(object: Object3D): Sphere {
  const root = localCopy(object)
  return new Box3().setFromObject(root).getBoundingSphere(new Sphere())
}

/** A copy of `object` at the origin, unrotated and unscaled, with its world matrices updated. */
function localCopy(object: Object3D): Object3D {
  const root = object.clone()
  root.position.set(0, 0, 0)
  root.quaternion.identity()
  root.scale.set(1, 1, 1)
  root.updateMatrixWorld(true)
  return root
}

/**
 * An impostor whose atlases are allocated but not drawn yet, with the render targets that hold them and the `ready`
 * fraction (0..1, dithered) its material draws.
 * @internal
 */
export interface ImpostorShell {
  impostor: Impostor
  options: ImpostorOptions
  albedo: RenderTarget
  normal: RenderTarget
  ready: UniformNode<'float', number>
}

/** Views of an impostor before dilation (one texel per pixel of the bake, no mipmaps). @internal */
export interface ImpostorViews {
  albedo: RenderTarget
  normal: RenderTarget
  dispose(): void
}

/**
 * Raw views of a bake: RGBA8 texels of the colour and surface atlases, row by row as the renderer reads them back.
 * What the impostor cache stores.
 */
export interface ImpostorPixels {
  /** Atlas width and height, pixels. */
  size: number
  albedo: Uint8Array
  normal: Uint8Array
}

function resolveOptions(options: Partial<ImpostorOptions>): ImpostorOptions {
  const o: ImpostorOptions = { ...DEFAULT_IMPOSTOR, ...options }
  o.frames = o.mode === 'billboard' ? 1 : Math.max(2, Math.round(o.frames))
  return o
}

function makeTarget(size: number, srgb: boolean, mipmaps: boolean, depth: boolean): RenderTarget {
  const rt = new RenderTarget(size, size, {
    depthBuffer: depth,
    generateMipmaps: mipmaps,
    minFilter: mipmaps ? LinearMipmapLinearFilter : NearestFilter,
    magFilter: mipmaps ? LinearFilter : NearestFilter
  })
  rt.texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace
  return rt
}

/**
 * The material, quad and (empty) mipmapped atlases of an impostor framed on `bounds`. Nothing is drawn until the
 * atlases are filled ({@link renderViews} or pixels from a cache, then {@link dilateImpostorViews}).
 * @internal
 */
export function createImpostorShell(bounds: Sphere, options: Partial<ImpostorOptions> = {}): ImpostorShell {
  const o = resolveOptions(options)
  const albedoTarget = makeTarget(o.size, true, true, false)
  const normalTarget = makeTarget(o.size, false, true, false)
  const geometry = new PlaneGeometry(2, 2)
  // Explicit bounds: the material moves and scales the quad per instance.
  geometry.boundingSphere = new Sphere(new Vector3(), Math.SQRT2)
  const ready = uniform(1)
  const { material, surface } = createImpostorMaterial(albedoTarget.texture, normalTarget.texture, o, bounds, ready)
  // The atlases are only reachable through shader nodes, so the material owns them: disposing it frees them too
  // (this is what `disposeLayers` relies on).
  const disposeMaterial = material.dispose.bind(material)
  material.dispose = () => {
    disposeMaterial()
    albedoTarget.dispose()
    normalTarget.dispose()
  }
  const impostor: Impostor = {
    texture: albedoTarget.texture,
    normalTexture: normalTarget.texture,
    surface,
    material,
    geometry,
    bounds,
    options: o,
    dispose() {
      material.dispose()
      geometry.dispose()
    }
  }
  return { impostor, options: o, albedo: albedoTarget, normal: normalTarget, ready }
}

/** Raw (undilated) view targets for a shell's atlas size. */
function createViews(size: number): ImpostorViews {
  const albedo = makeTarget(size, true, false, true)
  const normal = makeTarget(size, false, false, true)
  return {
    albedo,
    normal,
    dispose() {
      albedo.dispose()
      normal.dispose()
    }
  }
}

/** The renderer's own target, clear colour and auto-clear, put back before every await of a bake. */
function rendererState(renderer: Renderer) {
  const previous = {
    target: renderer.getRenderTarget(),
    autoClear: renderer.autoClear,
    clearColor: renderer.getClearColor(new Color()),
    clearAlpha: renderer.getClearAlpha()
  }
  return () => {
    renderer.setRenderTarget(previous.target)
    renderer.autoClear = previous.autoClear
    renderer.setClearColor(previous.clearColor, previous.clearAlpha)
  }
}

/**
 * Renders the views of `object` into raw targets: one unlit pass for base colour, one for the surface.
 * @internal
 */
export async function renderViews(
  renderer: Renderer,
  object: Object3D,
  shell: ImpostorShell,
  mask?: (source: Material) => Node<'float'> | number
): Promise<ImpostorViews> {
  const o = shell.options
  const frames = o.frames
  const billboard = o.mode === 'billboard'
  const bounds = shell.impostor.bounds
  const R = Math.max(bounds.radius, 1e-3)
  const root = localCopy(object)
  const meshes: { mesh: Mesh; material: Material | Material[] }[] = []
  root.traverse((child) => {
    const mesh = child as Mesh
    if (mesh.isMesh) meshes.push({ mesh, material: mesh.material })
  })
  const scene = new Scene()
  scene.add(root)
  const camera = new OrthographicCamera(-R, R, R, -R, R * 0.5, R * 3.5)
  const views = createViews(o.size)
  const restore = rendererState(renderer)
  // One bake material per source material and pass, shared by every mesh that uses it.
  const baked = new Map<string, Material>()
  const convertFor = (pass: 'albedo' | 'normal') => (m: Material) => {
    const key = `${pass}:${m.uuid}`
    let b = baked.get(key)
    if (!b) baked.set(key, (b = bakeMaterial(m, pass, mask?.(m) ?? 1)))
    return b
  }
  const passes: [RenderTarget, (m: Material) => Material][] = [
    [views.albedo, convertFor('albedo')],
    [views.normal, convertFor('normal')]
  ]
  try {
    for (const [target, convert] of passes) {
      for (const { mesh, material } of meshes) {
        mesh.material = Array.isArray(material) ? material.map(convert) : convert(material)
      }
      // The bake can run while the page's render loop is live (lazy impostors): hand the renderer back in its own
      // state before every await, so a frame drawn meanwhile goes to the canvas and not into a bake target.
      restore()
      await renderer.compileAsync(scene, camera)
      renderer.setRenderTarget(target)
      renderer.setClearColor(0x000000, 0)
      renderer.clear()
      renderer.autoClear = false
      for (let j = 0; j < frames; j++) {
        for (let i = 0; i < frames; i++) {
          const d = billboard ? new Vector3(0, 0, 1) : new Vector3(...frameDirection(i, j, frames, o.hemisphere))
          // Shift the frustum so this view lands in atlas cell (i, j): cells never overlap, so one target,
          // one clear and the default viewport are enough (no backend-specific viewport origin to worry about).
          camera.left = -R - 2 * R * i
          camera.right = camera.left + 2 * R * frames
          camera.bottom = -R - 2 * R * j
          camera.top = camera.bottom + 2 * R * frames
          camera.updateProjectionMatrix()
          camera.up.set(0, 1, 0)
          if (Math.abs(d.y) > 0.999) camera.up.set(0, 0, -1)
          camera.position.copy(bounds.center).addScaledVector(d, 2 * R)
          camera.lookAt(bounds.center)
          camera.updateMatrixWorld()
          renderer.render(scene, camera)
        }
      }
      restore()
    }
  } catch (err) {
    views.dispose()
    throw err
  } finally {
    for (const { mesh, material } of meshes) mesh.material = material
    // Free the bake's render objects (pipelines, per-object binding buffers): the renderer keeps them alive until their
    // material is disposed. They are only used by this bake and every draw has been submitted, so this is safe.
    for (const m of baked.values()) m.dispose()
    restore()
  }
  return views
}

/**
 * Writes cached raw views into new view targets, `rows` rows of each atlas per step, waiting `nextStep` between
 * steps so a load stays within a per-frame upload budget.
 * @internal
 */
export async function writeViews(
  renderer: Renderer,
  pixels: ImpostorPixels,
  rows: number,
  nextStep: () => Promise<void>,
  cancelled: () => boolean = () => false
): Promise<ImpostorViews | null> {
  const size = pixels.size
  const views = createViews(size)
  const restore = rendererState(renderer)
  try {
    for (const [target, data] of [
      [views.albedo, pixels.albedo],
      [views.normal, pixels.normal]
    ] as const) {
      // Allocates the target on the GPU (a copy needs it to exist) and starts it transparent.
      renderer.setRenderTarget(target)
      renderer.setClearColor(0x000000, 0)
      renderer.clear()
      restore()
      const strip = new DataTexture(new Uint8Array(size * rows * 4), size, rows, RGBAFormat, UnsignedByteType)
      strip.colorSpace = target.texture.colorSpace
      strip.generateMipmaps = false
      strip.minFilter = strip.magFilter = NearestFilter
      try {
        for (let y = 0; y < size; y += rows) {
          ;(strip.image.data as Uint8Array).set(data.subarray(y * size * 4, (y + rows) * size * 4))
          strip.needsUpdate = true
          renderer.copyTextureToTexture(strip, target.texture, null, new Vector2(0, y))
          await nextStep()
          if (cancelled()) {
            views.dispose()
            return null
          }
        }
      } finally {
        strip.dispose()
      }
    }
  } catch (err) {
    views.dispose()
    throw err
  }
  return views
}

/** Reads raw views back (for the cache). @internal */
export async function readViews(renderer: Renderer, views: ImpostorViews): Promise<ImpostorPixels> {
  const size = views.albedo.width
  const read = async (t: RenderTarget) =>
    new Uint8Array((await renderer.readRenderTargetPixelsAsync(t, 0, 0, size, size)).buffer.slice(0, size * size * 4))
  return { size, albedo: await read(views.albedo), normal: await read(views.normal) }
}

/**
 * Fills a shell's mipmapped atlases from raw views: opaque texels as they are, the transparent ones around them
 * dilated, so filtering and mipmaps never bleed the clear colour into silhouettes.
 * @internal
 */
export async function dilateImpostorViews(renderer: Renderer, views: ImpostorViews, shell: ImpostorShell) {
  const o = shell.options
  const dilateGeo = new PlaneGeometry(2, 2)
  const dilateCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 2)
  dilateCamera.position.set(0, 0, 1)
  dilateCamera.lookAt(0, 0, 0)
  dilateCamera.updateMatrixWorld()
  const dilatePasses: [RenderTarget, MeshBasicNodeMaterial][] = [
    [shell.albedo, createDilateMaterial(views.albedo.texture, views.albedo.texture, o.size, o.frames, false)],
    [shell.normal, createDilateMaterial(views.normal.texture, views.albedo.texture, o.size, o.frames, true)]
  ]
  const dilateScene = new Scene()
  const dilateMesh = new Mesh(dilateGeo, dilatePasses[0][1])
  dilateScene.add(dilateMesh)
  const restore = rendererState(renderer)
  try {
    for (const [target, mat] of dilatePasses) {
      dilateMesh.material = mat
      restore()
      await renderer.compileAsync(dilateScene, dilateCamera)
      renderer.setRenderTarget(target)
      renderer.setClearColor(0x000000, 0)
      renderer.clear()
      renderer.render(dilateScene, dilateCamera)
      restore()
    }
  } finally {
    for (const [, mat] of dilatePasses) mat.dispose()
    dilateGeo.dispose()
    restore()
  }
}

/**
 * A copy of `source` that outputs its base colour, or its surface (`normal`, `roughness`, `mask`) unlit, keeping its
 * alpha test and displacement.
 */
function bakeMaterial(source: Material, pass: 'albedo' | 'normal', mask: Node<'float'> | number): Material {
  if (!(source as NodeMaterial).isNodeMaterial) {
    // Classic materials: approximate with a node material carrying the common colour/alpha properties.
    const s = source as any
    const m = new MeshStandardNodeMaterial()
    for (const k of ['color', 'map', 'alphaMap', 'alphaTest', 'vertexColors', 'side', 'opacity', 'roughness'])
      if (s[k] !== undefined) (m as any)[k] = s[k]
    return bakeMaterial(m, pass, mask)
  }
  const m = (source as NodeMaterial).clone()
  m.transparent = false
  m.depthWrite = true
  m.blending = NormalBlending // the normal pass writes the mask as alpha (see enableAlphaToCoverage)
  if (m.alphaTest <= 0 && (source as NodeMaterial).transparent) m.alphaTest = 0.5
  m.outputNode =
    pass === 'albedo'
      ? vec4(diffuseColor.rgb, 1)
      : vec4(octEncodeNode(normalize(normalWorld), false), roughnessOf(m), mask)
  return m
}

/**
 * Turns on alpha-to-coverage, writing colour only. three draws A2C materials unblended, so their alpha (the coverage)
 * lands in the target and the canvas shows the page through it: dark dotted outlines on WebGPU, light halos on
 * WebGL2 (common 116). Blending colour One/Zero and alpha Zero/One keeps the target's alpha.
 */
export function enableAlphaToCoverage<M extends Material>(material: M): M {
  material.alphaToCoverage = true
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = ZeroFactor
  material.blendSrcAlpha = ZeroFactor
  material.blendDstAlpha = OneFactor
  return material
}

/** TSL: the roughness a material shades with: its `roughnessNode`, else its `roughness` number. */
function roughnessOf(m: NodeMaterial): any {
  const o = m as any
  return o.roughnessNode ?? float(typeof o.roughness === 'number' ? o.roughness : 1)
}

/** TSL: ±1 per component, with +1 for zero (unlike `sign`). */
const signNotZero = (v: any) => step(0, v).mul(2).sub(1)

/** TSL mirror of `octEncode`. */
function octEncodeNode(d: any, hemisphere: boolean): any {
  if (hemisphere) {
    const y = max(d.y, 0)
    const p = vec2(d.x, d.z).div(abs(d.x).add(y).add(abs(d.z)).max(1e-5))
    return vec2(p.x.add(p.y), p.x.sub(p.y)).add(1).mul(0.5)
  }
  const p = vec2(d.x, d.z).div(abs(d.x).add(abs(d.y)).add(abs(d.z)).max(1e-5))
  const folded = float(1)
    .sub(abs(vec2(p.y, p.x)))
    .mul(signNotZero(p))
  return select(d.y.lessThan(0), folded, p).add(1).mul(0.5)
}

/** TSL mirror of `octDecode`. */
function octDecodeNode(uvIn: any, hemisphere: boolean): any {
  if (hemisphere) {
    const a = uvIn.mul(2).sub(1)
    const p = vec2(a.x.add(a.y), a.x.sub(a.y)).mul(0.5)
    return normalize(vec3(p.x, float(1).sub(abs(p.x)).sub(abs(p.y)), p.y))
  }
  const p = uvIn.mul(2).sub(1)
  const y = float(1).sub(abs(p.x)).sub(abs(p.y))
  const folded = float(1)
    .sub(abs(vec2(p.y, p.x)))
    .mul(signNotZero(p))
  const q = select(y.lessThan(0), folded, p)
  return normalize(vec3(q.x, y, q.y))
}

/** Right / up axes of a camera looking along `-d` with three.js' `lookAt` convention (and the bake's up rule). */
function basisNode(d: any) {
  const up = select(abs(d.y).greaterThan(0.999), vec3(0, 0, -1), vec3(0, 1, 0))
  const right = normalize(cross(up, d))
  return { right, up: cross(d, right) }
}

/** Border dilation radius in texels inside each atlas cell before mipmap generation. */
const DILATE_RADIUS = 5

/**
 * Fullscreen post-bake dilation pass: preserves opaque texels verbatim and fills transparent background texels within
 * {@link DILATE_RADIUS} pixels from the nearest opaque texel inside the same atlas cell. Coverage comes from the
 * albedo pass so normal-atlas pixels with `mask === 0` (trunks, rocks) are still treated as solid surface.
 */
function createDilateMaterial(
  source: Texture,
  coverage: Texture,
  size: number,
  frames: number,
  isNormal: boolean
): MeshBasicNodeMaterial {
  const texel = float(1).div(size)
  const dilate = Fn(() => {
    const gridUv = uv() as any
    const cell = min(floor(gridUv.mul(frames)), vec2(frames - 1))
    const cellMin = cell.div(frames).add(texel.mul(0.5))
    const cellMax = cell.add(1).div(frames).sub(texel.mul(0.5))
    const toAtlasUv = (p: any) => vec2(p.x, float(1).sub(p.y))

    const centerUv = toAtlasUv(clamp(gridUv, cellMin, cellMax))
    const cov = texture(coverage, centerUv, 0)
    const center = isNormal ? texture(source, centerUv, 0) : cov
    const out = (isNormal ? vec4(0.5, 0.5, 0.85, 0) : vec4(0, 0, 0, 0)).toVar()

    If(cov.a.greaterThanEqual(0.5), () => {
      out.assign(center)
    }).Else(() => {
      const bestDist = float(1e6).toVar()
      Loop(
        { start: int(-DILATE_RADIUS), end: int(DILATE_RADIUS), type: 'int', condition: '<=' },
        { start: int(-DILATE_RADIUS), end: int(DILATE_RADIUS), type: 'int', condition: '<=' },
        ({ i: dy, j: dx }: any) => {
          const d2 = float(dx.mul(dx).add(dy.mul(dy)))
          If(
            d2
              .greaterThan(0)
              .and(d2.lessThanEqual(DILATE_RADIUS * DILATE_RADIUS))
              .and(d2.lessThan(bestDist)),
            () => {
              const sampleUv = toAtlasUv(clamp(gridUv.add(vec2(float(dx), float(dy)).mul(texel)), cellMin, cellMax))
              const sCov = texture(coverage, sampleUv, 0)
              If(sCov.a.greaterThanEqual(0.5), () => {
                bestDist.assign(d2)
                out.assign(isNormal ? texture(source, sampleUv, 0) : vec4(sCov.rgb, float(0)))
              })
            }
          )
        }
      )
    })
    return out
  })

  const material = new MeshBasicNodeMaterial()
  material.fragmentNode = dilate()
  material.transparent = false
  material.blending = NoBlending
  material.depthTest = false
  material.depthWrite = false
  material.fog = false
  material.toneMapped = false
  return material
}

/**
 * The impostor material. Per instance it reads `scatterPosition` (xyz = base position in the mesh's local space, w = uniform scale) and
 * `scatterParams` (x = yaw in radians, y = brightness tint), which `Scatter` fills for impostor LODs.
 */
function createImpostorMaterial(
  albedo: Texture,
  normals: Texture,
  o: ImpostorOptions,
  bounds: Sphere,
  ready: Node<'float'>
) {
  const billboard = o.mode === 'billboard'
  const N = o.frames
  const aPos = attribute('scatterPosition', 'vec4')
  const aPar = attribute('scatterParams', 'vec4')
  const c = cos(aPar.x)
  const s = sin(aPar.x)
  // Rotation about +Y by `yaw` (three.js convention) and its inverse.
  const rot = (v: any) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)))
  const unrot = (v: any) => vec3(v.x.mul(c).sub(v.z.mul(s)), v.y, v.z.mul(c).add(v.x.mul(s)))

  const center = aPos.xyz.add(rot(vec3(bounds.center.x, bounds.center.y, bounds.center.z).mul(aPos.w)))
  // `scatterPosition` is in the mesh's local space, which a Scatter on a tangent frame or floating origin rotates and
  // moves away from world space: face the camera in that space, or the quads turn edge-on (common 132).
  const toCamRaw = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz.sub(center)
  const toCam = billboard ? normalize(vec3(toCamRaw.x, 0, toCamRaw.z).add(vec3(0, 0, 1e-5))) : normalize(toCamRaw)
  const view = basisNode(toCam)
  const v = (node: any, name: string): any => varying(node, name)

  const material = new MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 })
  // Alpha is coverage (see `surface.alpha` below), drawn with alpha-to-coverage and no alpha test: three's A2C ramp
  // starts at `alphaTest`, which would thin far impostors whose mipmapped alpha falls below it (common 137).
  enableAlphaToCoverage(material)
  material.positionNode = center.add(
    view.right.mul(positionGeometry.x).add(view.up.mul(positionGeometry.y)).mul(bounds.radius).mul(aPos.w)
  )

  const inset = 0.5 / Math.max(1, o.size / N)
  const cellUv = clamp(uv() as any, inset, 1 - inset)
  // Both albedo and normal atlases come from `RenderTarget`s: WGSL samples top-down directly while GLSL flips Y inside
  // `TextureNode` whenever `isRenderTargetTexture` is true, so `1 - rawUv.y` stays right-side up on both backends.
  const sampleAt = (cellCoord: any) => {
    const rawUv = cellCoord.add(cellUv).div(N)
    const atlasUv = vec2(rawUv.x, float(1).sub(rawUv.y))
    return {
      color: texture(albedo, atlasUv),
      surface: texture(normals, atlasUv)
    }
  }

  let rgb: any
  let alpha: any
  let n: any
  let roughness: any
  let mask: any
  const vTint = v(aPar.y, 'vImpostorTint')

  if (billboard) {
    const single = sampleAt(vec2(0, 0))
    rgb = single.color.rgb
    alpha = single.color.a
    n = rot(octDecodeNode(single.surface.rg, false))
    roughness = single.surface.b
    mask = single.surface.a
  } else {
    // 3-frame barycentric blending across the octahedral triangle containing `unrot(toCam)` prevents orbit popping.
    const nGrid = float(N - 1)
    const grid = clamp(octEncodeNode(unrot(toCam), o.hemisphere), 0, 1).mul(nGrid)
    const base = min(floor(grid), vec2(nGrid.sub(1)))
    const f = grid.sub(base)
    const c0 = base
    const c1 = base.add(select(f.x.greaterThanEqual(f.y), vec2(1, 0), vec2(0, 1)))
    const c2 = base.add(vec2(1, 1))
    const w0 = float(1).sub(max(f.x, f.y))
    const w1 = abs(f.x.sub(f.y))
    const w2 = min(f.x, f.y)

    const vCells01 = v(vec4(c0, c1), 'vImpostorCells01')
    const vCell2 = v(c2, 'vImpostorCell2')
    const vWeights = v(vec3(w0, w1, w2), 'vImpostorWeights')

    const t0 = sampleAt(vCells01.xy)
    const t1 = sampleAt(vCells01.zw)
    const t2 = sampleAt(vCell2)
    alpha = t0.color.a.mul(vWeights.x).add(t1.color.a.mul(vWeights.y)).add(t2.color.a.mul(vWeights.z))

    // Weight colour, normal, roughness and mask by coverage * barycentric weight so empty frames do not dilute silhouettes.
    const cw0 = vWeights.x.mul(t0.color.a)
    const cw1 = vWeights.y.mul(t1.color.a)
    const cw2 = vWeights.z.mul(t2.color.a)
    const invCw = float(1).div(max(cw0.add(cw1).add(cw2), 1e-4))
    rgb = t0.color.rgb.mul(cw0).add(t1.color.rgb.mul(cw1)).add(t2.color.rgb.mul(cw2)).mul(invCw)

    const n0 = octDecodeNode(t0.surface.rg, false)
    const n1 = octDecodeNode(t1.surface.rg, false)
    const n2 = octDecodeNode(t2.surface.rg, false)
    const blendedNormal = n0.mul(cw0).add(n1.mul(cw1)).add(n2.mul(cw2))
    const safeNormal = select(dot(blendedNormal, blendedNormal).greaterThan(1e-6), blendedNormal, vec3(0, 1, 0))
    n = rot(normalize(safeNormal))
    roughness = t0.surface.b.mul(cw0).add(t1.surface.b.mul(cw1)).add(t2.surface.b.mul(cw2)).mul(invCw)
    mask = t0.surface.a.mul(cw0).add(t1.surface.a.mul(cw1)).add(t2.surface.a.mul(cw2)).mul(invCw)
  }

  // Coverage: where the atlas is magnified or about 1:1 (near the mesh hand-off), an anti-aliased cutout at
  // `alphaTest`, matching the bake's cut-out leaves; once it is minified the mipmapped alpha is already the share of
  // the footprint the object covers, so it is used as it is and far crowns keep their cover instead of thinning.
  const texelRate = max(fwidth((uv() as any).x), fwidth((uv() as any).y)).mul(o.size / N)
  const sharp = alpha
    .sub(o.alphaTest)
    .div(max(fwidth(alpha), 1e-4))
    .add(0.5)
    .clamp(0, 1)
  const coverage = mix(sharp, alpha, log2(max(texelRate, 1e-4)).clamp(0, 1))

  // The bake stores object-space normals; yaw is the only instance rotation, so turning it by yaw gives the world
  // normal of the surface pixel the chosen view shows. It is the same normal at every view, so lighting and the
  // weather states driven by it (snow on upward faces) do not shift as the camera moves.
  const surface: ImpostorSurface = {
    color: rgb.mul(vTint),
    alpha: coverage,
    normal: n,
    roughness,
    mask
  }
  material.colorNode = vec4(surface.color, surface.alpha)
  // Dithered crossfade from the last mesh level (`ScatterLOD.fade`), and the fade-in of a lazily baked impostor.
  material.maskNode = scatterFadeMask(ready).and(coverage.greaterThan(0))
  material.normalNode = cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(n, 0))).xyz.normalize()
  material.roughnessNode = surface.roughness
  return { material, surface }
}
