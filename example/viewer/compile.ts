import type { BuildOptions } from 'esbuild-wasm'
import { resolveImport } from './source.ts'

// Use the same graph for the page and its worker entry points. Keep third-party code out of the WASM compiler.
export function buildOptions(entry: string, files: Map<string, string>, base: string): BuildOptions {
  const entries: Record<string, string> = { main: entry }
  const workers = new Map<string, string>()
  const worker = (spec: string, from: string) => {
    const path = resolveImport(spec, from, (p) => files.has(p))
    if (!path) throw new Error('Missing worker ' + spec + ' in ' + from)
    if (!workers.has(path)) {
      const key = 'worker' + workers.size
      entries[key] = path
      workers.set(path, key)
    }
    return 'globalThis.__workerURLs.' + workers.get(path)
  }
  const urlRE = /new URL\(\s*['"]([^'"]+\.ts)['"],\s*import\.meta\.url\)/g
  for (const [path, code] of files) {
    for (const m of code.matchAll(/^(?:import .*? from )['"]([^'"]+\?worker)['"]/gm)) worker(m[1], path)
    for (const m of code.matchAll(urlRE)) worker(m[1], path)
  }
  return {
    entryPoints: entries,
    write: false,
    bundle: true,
    format: 'esm',
    target: 'esnext',
    jsx: 'automatic',
    outdir: '/out',
    logLevel: 'silent',
    plugins: [
      {
        name: 'workspace',
        setup(build) {
          build.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
            if (kind === 'entry-point') return { path, namespace: 'source' }
            const local = resolveImport(path, importer, (p) => files.has(p))
            if (local) return { path: local, namespace: path.endsWith('?worker') ? 'worker' : 'source' }
            if (path.startsWith('.') || path.startsWith('/') || path.startsWith('threejs-'))
              return { errors: [{ text: 'Missing module ' + path + ' in ' + importer }] }
            if (path.startsWith(base)) return { path, external: true }
            if (
              !/^(react|react\/jsx-runtime|react-dom\/client|@react-three\/(fiber|drei)|leva|h3-js|three(\/[\w./-]+)?)$/.test(
                path
              )
            )
              return { errors: [{ text: 'Dependency unavailable: ' + path }] }
            if (path.startsWith('react')) return { path, namespace: 'commonjs' }
            return { path: base + path + '.js', external: true }
          })
          build.onLoad({ filter: /.*/, namespace: 'commonjs' }, ({ path }) => ({
            contents: `import value from "${base}${path}.js"; module.exports=value`
          }))
          build.onLoad({ filter: /.*/, namespace: 'worker' }, ({ path }) => ({
            contents: `export default class extends Worker {constructor(){super(globalThis.__workerURLs.${workers.get(path)},{type:'module'})}}`
          }))
          build.onLoad({ filter: /.*/, namespace: 'source' }, ({ path }) => ({
            contents: files.get(path)!.replace(urlRE, (_, spec) => worker(spec, path)),
            loader: path.endsWith('.tsx') ? 'tsx' : 'ts'
          }))
        }
      }
    ]
  }
}
