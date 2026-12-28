import assert from 'node:assert/strict'
import { vendors } from '../example/viewer/assets.ts'
import { build } from 'esbuild'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { buildOptions } from '../example/viewer/compile.ts'
import { listDemos, loadGraph, localDeps } from '../example/viewer/source.ts'
const has = (p) => /\.(tsx?|html)$/.test(p) && existsSync('.' + p)
const demos = listDemos(readdirSync('example', { recursive: true }).filter((p) => p.endsWith('.html')))
const pages = demos.flatMap((d) => [d.react, d.vanilla].filter(Boolean))
const catalog = readFileSync('example/demos.html', 'utf8')
const deps = await vendors()
const base = 'https://example.test/editor-deps/'
for (const page of pages) {
  assert.ok(catalog.includes(`'${page}'`), `Demo missing from catalog: ${page}`)
  const path = '/example/' + page
  const files = await loadGraph(path, has, async (p) => readFileSync('.' + p, 'utf8'))
  const entry = localDeps(path, files.get(path), has)[0]
  try {
    const result = await build({ ...buildOptions(entry, files, base), metafile: true })
    for (const output of Object.values(result.metafile.outputs)) {
      for (const dep of output.imports) {
        assert.ok(deps.has(dep.path.slice(base.length)), `Missing prebuilt dependency: ${dep.path}`)
      }
    }
  } catch (e) {
    console.log(page, e.message.slice(0, 280))
    process.exitCode = 1
  }
}
console.log('Checked', pages.length, 'demo entry points')
