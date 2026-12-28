// Node-only. Serve the same static assets in development and in a relative-base site build.
import { build } from 'esbuild'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Plugin } from 'vite'

export async function vendors() {
  const deps = [
    'react',
    'react/jsx-runtime',
    'react-dom/client',
    '@react-three/fiber',
    '@react-three/drei',
    'leva',
    'h3-js',
    'three',
    'three/webgpu',
    'three/tsl',
    ...[
      'controls/OrbitControls',
      'gpgpu/CountingSort',
      'libs/lil-gui.module.min',
      'loaders/GLTFLoader',
      'objects/SkyMesh',
      'tsl/display/BloomNode',
      'tsl/display/DenoiseNode',
      'tsl/display/GTAONode',
      'utils/BufferGeometryUtils'
    ].map((p) => 'three/addons/' + p + '.js')
  ]
  const result = await build({
    entryPoints: Object.fromEntries(deps.map((d) => [d, d])),
    bundle: true,
    format: 'esm',
    splitting: true,
    outdir: 'editor-deps',
    write: false,
    minify: true,
    target: 'esnext'
  })
  return new Map(result.outputFiles.map((f) => [relative('editor-deps', f.path).split(sep).join('/'), f.contents]))
}

export function viewerAssets(repo: string): Plugin {
  let cache: ReturnType<typeof vendors> | undefined
  const id = 'virtual:viewer-sources'
  return {
    name: 'viewer-assets',
    transformIndexHtml(_html, context) {
      const page = relative(join(repo, 'example'), context.filename).split(sep).join('/')
      if (!/^(world|[\w-]+\/(react|vanilla)\/[\w-]+)\.html$/.test(page)) return
      const href = (page.includes('/') ? '../../' : './') + 'viewer.html?demo=' + page
      return [
        {
          tag: 'script',
          injectTo: 'body',
          children: `
        if (window.top === window && !['shot','clean','embed'].some(key => new URLSearchParams(location.search).has(key))) {
          const edit = document.createElement('a')
          edit.href = ${JSON.stringify(href)}
          edit.textContent = '〈/〉 Edit demo'
          edit.style.cssText = 'position:fixed;bottom:12px;left:12px;z-index:10000;padding:6px 10px;background:#0d1117e6;border:1px solid #ffffff36;color:#e6edf3;border-radius:6px;text-decoration:none;font:600 12px system-ui'
          document.body.append(edit)
        }`
        }
      ]
    },
    resolveId(name) {
      if (name === id || name.startsWith(id + '/')) return '\0' + name
    },
    load(name) {
      if (!name.startsWith('\0' + id)) return
      // One lazy request per package rather than hundreds of raw module fetches competing with the demo.
      const group = name.slice(id.length + 2)
      const groups: Record<string, Record<string, string>> = {}
      for (const dir of [
        'example',
        ...readdirSync(join(repo, 'packages'))
          .filter((d) => existsSync(join(repo, 'packages', d, 'src')))
          .map((d) => 'packages/' + d + '/src')
      ]) {
        for (const rel of readdirSync(join(repo, dir), { recursive: true, encoding: 'utf8' })) {
          const path = '/' + dir + '/' + rel.split(sep).join('/')
          if (!/\.(tsx?|html)$/.test(path) || /\.(test|d)\.ts$/.test(path)) continue
          if (
            dir !== 'example'
              ? !/^\/packages\/[^/]+\/src\//.test(path)
              : /^\/example\/(viewer\/|public\/|dist\/|vite.config.ts)/.test(path)
          )
            continue
          const key = dir === 'example' ? 'example' : path.split('/')[2]
          if (group && group !== key) continue
          const file = join(repo, path)
          this.addWatchFile(file)
          ;(groups[key] ??= {})[path] = group ? readFileSync(file, 'utf8') : ''
        }
      }
      if (group) return 'export default ' + JSON.stringify(groups[group])
      return (
        'export default [' +
        Object.entries(groups)
          .map(
            ([key, files]) =>
              '[' + JSON.stringify(Object.keys(files)) + ',()=>import("' + id + '/' + key + '").then(m=>m.default)]'
          )
          .join(',') +
        ']'
      )
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0]
        if (!path?.startsWith('/demo/editor-deps/')) return next()
        try {
          const file = (await (cache ??= vendors())).get(path.slice('/demo/editor-deps/'.length))
          if (!file) return next()
          res.setHeader('Content-Type', 'text/javascript')
          res.end(file)
        } catch (err) {
          next(err)
        }
      })
    },
    async generateBundle() {
      for (const [path, source] of await (cache ??= vendors()))
        this.emitFile({ type: 'asset', fileName: 'editor-deps/' + path, source })
    }
  }
}
