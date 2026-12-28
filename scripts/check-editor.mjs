import { build } from 'esbuild'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { buildOptions } from '../example/viewer/compile.ts'
import { listDemos, loadGraph, localDeps } from '../example/viewer/source.ts'
const has = (p) => /\.(tsx?|html)$/.test(p) && existsSync('.' + p)
const demos = listDemos(readdirSync('example', { recursive: true }).filter((p) => p.endsWith('.html')))
const pages = demos.flatMap((d) => [d.react, d.vanilla].filter(Boolean))
for (const page of pages) {
  const path = '/example/' + page
  const files = await loadGraph(path, has, async (p) => readFileSync('.' + p, 'utf8'))
  const entry = localDeps(path, files.get(path), has)[0]
  try {
    await build(buildOptions(entry, files, 'https://example.test/editor-deps/'))
  } catch (e) {
    console.log(page, e.message.slice(0, 280))
    process.exitCode = 1
  }
}
console.log('Checked', pages.length, 'demo entry points')
