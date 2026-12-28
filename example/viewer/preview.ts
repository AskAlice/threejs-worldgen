import * as compiler from 'esbuild-wasm'
import wasmURL from 'esbuild-wasm/esbuild.wasm?url'
import { buildOptions } from './compile'
import { loadGraph, resolveImport } from './source'

let ready: Promise<void> | undefined
export async function preview(
  page: string,
  edits: Map<string, string>,
  has: (p: string) => boolean,
  load: (p: string) => Promise<string>
) {
  await (ready ??= compiler.initialize({ wasmURL }))
  const path = '/example/' + page
  const files = await loadGraph(path, has, async (p) => edits.get(p) ?? (await load(p)))
  const doc = new DOMParser().parseFromString(files.get(path)!, 'text/html')
  const script = doc.querySelector<HTMLScriptElement>('script[type="module"][src]')
  const entry = script && resolveImport(script.getAttribute('src')!, path, has)
  if (!script || !entry) throw new Error('Expected a local module script in ' + page)
  const base = doc.createElement('base')
  base.href = new URL(page, location.href).href
  doc.head.prepend(base)
  const result = await compiler.build(buildOptions(entry, files, new URL('editor-deps/', location.href).href))
  const urls: string[] = []
  const url = (code: string) => {
    const u = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    urls.push(u)
    return u
  }
  const workers: Record<string, string> = {}
  for (const file of result.outputFiles!) {
    const key = file.path.split('/').pop()!.slice(0, -3)
    if (key === 'main') script.src = url(file.text)
    else workers[key] = url(file.text)
  }
  const init = doc.createElement('script')
  init.textContent = `globalThis.__workerURLs=${JSON.stringify(workers)};
  const report=message=>parent.postMessage({editorError:String(message)},location.origin==='null'?'*':location.origin);
  addEventListener('error',e=>report(e.message||'Unable to load '+e.target?.src),true);
  addEventListener('unhandledrejection',e=>report(e.reason));`
  doc.head.prepend(init)
  return {
    html: '<!doctype html>' + doc.documentElement.outerHTML,
    dispose: () => urls.forEach((u) => URL.revokeObjectURL(u))
  }
}
