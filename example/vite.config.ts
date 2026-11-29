import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { existsSync, readdirSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'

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
  'worldgen'
]
const name = (dir: string) => (dir === 'worldgen' ? 'threejs-worldgen' : `threejs-${dir}`)

export default defineConfig({
  plugins: [react(), flatRedirects()],
  // Demos run straight from each package's src/, so edits show up without a build.
  resolve: {
    alias: [
      { find: /^threejs-biomes\/worker(\?worker)?$/, replacement: src('biomes/src/worker.ts') + '$1' },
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
