import {
  DepthFormat,
  DepthStencilFormat,
  FloatType,
  UnsignedInt248Type,
  UnsignedIntType,
  type Node
} from 'three/webgpu'
import { screenUV, viewportDepthTexture } from 'three/tsl'

interface DepthState {
  renderer: any
}

function adapt(node: any, state: DepthState): any {
  const get = node.getTextureForReference.bind(node)
  node.getTextureForReference = (reference: any = null) => {
    const tex = get(reference)
    const r = state.renderer
    if (!tex?.isDepthTexture || r?.backend?.isWebGPUBackend !== true) return tex
    let format: number = DepthFormat
    let type: number = UnsignedIntType
    if (reference?.isRenderTarget) {
      if (reference.depthTexture) {
        format = reference.depthTexture.format
        type = reference.depthTexture.type
      } else if (reference.stencilBuffer) {
        format = DepthStencilFormat
        type = UnsignedInt248Type
      }
    } else {
      const stencil = r.stencil === true
      format = stencil ? DepthStencilFormat : DepthFormat
      type = r.reversedDepthBuffer === true ? FloatType : stencil ? UnsignedInt248Type : UnsignedIntType
    }
    if (tex.format !== format || tex.type !== type) {
      tex.format = format
      tex.type = type
      tex.needsUpdate = true
    }
    return tex
  }
  for (const method of ['updateReference', 'updateBefore']) {
    const original = node[method].bind(node)
    node[method] = (frame: any) => {
      state.renderer = frame.renderer
      return original(frame)
    }
  }
  const clone = node.clone.bind(node)
  node.clone = () => adapt(clone(), state)
  return node
}

/**
 * `viewportDepthTexture(uv)` whose framebuffer copy takes the depth format of the target being drawn. With
 * `reversedDepthBuffer`, a `RenderPipeline` pass has a `depth32float` depth texture while three's shared copy
 * is `depth24plus`, so the plain node fails to copy every frame on WebGPU. `.sample(uv)` reads share the copy.
 */
export function sceneDepthTexture(uv: Node = screenUV): ReturnType<typeof viewportDepthTexture> {
  return adapt(viewportDepthTexture(uv), { renderer: null })
}
