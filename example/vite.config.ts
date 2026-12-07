import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { basename, extname, join, relative, resolve, sep } from 'node:path'

/** Every source .html under `dir`, recursively, as absolute paths (Rollup accepts a list of HTML entries). */
const SKIP_DIRS = new Set(['dist', 'public', 'node_modules', '.git'])
const htmlPages = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? SKIP_DIRS.has(e.name)
        ? []
        : htmlPages(join(dir, e.name))
      : e.name.endsWith('.html')
        ? [join(dir, e.name)]
        : []
  )

const root = fileURLToPath(new URL('.', import.meta.url))

/**
 * Demos used to sit flat in example/ and READMEs already on npm link them there, so each grouped page also gets a
 * redirect at its old flat URL (`demo/r3f.html` to `demo/grass/react/r3f.html`). A real page of that name wins.
 */
const flatRedirects = (): Plugin => ({
  name: 'flat-redirects',
  apply: 'build',
  generateBundle() {
    for (const page of htmlPages(root)) {
      const to = relative(root, page).split(sep).join('/')
      const fileName = basename(page)
      if (!to.includes('/') || existsSync(join(root, fileName))) continue
      this.emitFile({
        type: 'asset',
        fileName,
        source: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="refresh" content="0; url=${to}" />
    <title>Moved to ${to}</title>
  </head>
  <body>
    <p>This demo now lives at <a href="${to}">${to}</a>.</p>
  </body>
</html>
`
      })
    }
  }
})

/**
 * The site serves landing/media/ and media/ at /media/ (landing/build.mjs copies both, landing/ first), and the demo
 * index's thumbnails point there. The dev server mirrors that, so the thumbnails show under `npm run dev` too.
 */
const MEDIA_DIRS = ['../landing/media', '../media'].map((d) => fileURLToPath(new URL(`${d}/`, import.meta.url)))
const MEDIA_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}
const devMedia = (): Plugin => ({
  name: 'dev-media',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/media', (req, res, next) => {
      const path = decodeURIComponent((req.url ?? '').split('?')[0])
      const type = MEDIA_TYPES[extname(path).toLowerCase()]
      const file =
        type &&
        MEDIA_DIRS.map((dir) => resolve(dir, `.${path}`)).find((f, i) => f.startsWith(MEDIA_DIRS[i]) && existsSync(f))
      if (!file) return next()
      res.setHeader('Content-Type', type)
      res.setHeader('Content-Length', statSync(file).size)
      createReadStream(file).pipe(res)
    })
  }
})

/**
 * Blender-exported WFC tilesets (gitignored, built by scripts/blender/cfg_export.py and wfc_tiles.py) served at
 * /assets/cfg/, /assets/wfc/ and /assets/glb/ in dev, so the WFC demos find them without the /@fs/ fallback.
 */
const BLENDER_ASSETS: Record<string, string> = {
  '/assets/cfg': fileURLToPath(new URL('../scripts/blender/assets/cfg/', import.meta.url)),
  '/assets/wfc': fileURLToPath(new URL('../scripts/blender/assets/wfc/', import.meta.url)),
  '/assets/glb': fileURLToPath(new URL('../scripts/blender/assets/glb/', import.meta.url))
}
const ASSET_TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
}
const devBlenderAssets = (): Plugin => ({
  name: 'dev-blender-assets',
  apply: 'serve',
  configureServer(server) {
    for (const [mount, dir] of Object.entries(BLENDER_ASSETS)) {
      server.middlewares.use(mount, (req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0])
        const type = ASSET_TYPES[extname(path).toLowerCase()]
        const file = type && resolve(dir, `.${path}`)
        if (!file || !file.startsWith(dir) || !existsSync(file)) return next()
        res.setHeader('Content-Type', type)
        res.setHeader('Content-Length', statSync(file).size)
        createReadStream(file).pipe(res)
      })
    }
  }
})

const src = (p: string) => fileURLToPath(new URL(`../packages/${p}`, import.meta.url))
const packages = [
  'heightfield',
  'biomes',
  'scatter',
  'trees',
  'water',
  'particles',
  'weathering',
  'fauna',
  'city',
  'props',
  'vehicles',
  'sky',
  'grass',
  'wave-function-collapse',
  'worldgen'
]
const name = (dir: string) => (dir === 'worldgen' ? 'threejs-worldgen' : `threejs-${dir}`)

export default defineConfig({
  plugins: [react(), flatRedirects(), devMedia(), devBlenderAssets()],
  // Demos run straight from each package's src/, so edits show up without a build.
  resolve: {
    alias: [
      { find: /^threejs-biomes\/worker(\?worker)?$/, replacement: src('biomes/src/worker.ts') + '$1' },
      { find: /^threejs-wave-function-collapse\/core$/, replacement: src('wave-function-collapse/src/core.ts') },
      ...packages.flatMap((dir) => [
        { find: new RegExp(`^${name(dir)}/react$`), replacement: src(`${dir}/src/react.tsx`) },
        { find: new RegExp(`^${name(dir)}$`), replacement: src(`${dir}/src/index.ts`) }
      ])
    ]
  },
  // Reachable over the tailnet (tailscale serve) as well as localhost. 8460 is deliberately far from
  // Vite's 5173 so this server never collides with another project's dev server; strictPort fails
  // loudly rather than drifting to another port.
  server: { port: 8460, strictPort: true, allowedHosts: ['.ts.net', 'localhost', '127.0.0.1'] },
  worker: { format: 'es' },
  build: {
    target: 'esnext',
    rollupOptions: {
      // Every page under example/, recursively: demos are grouped <package>/<vanilla|react>/<page>.html.
      input: htmlPages(root)
    }
  }
})
