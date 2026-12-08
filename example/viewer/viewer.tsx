// The demo viewer (example/viewer.html): pick a package and demo, switch its three.js / React Three Fiber variant in
// the tabs above the live page, and read its source in a Sandpack editor beside a VS Code style file tree. Sources are
// the demo's whole local import graph (demo files, example/shared/ and the packages' src/), so ctrl/cmd+click on a
// name imported from a package opens its definition. The page itself runs in an iframe from this same server, since
// the demos need WebGPU, workers and Vite's aliases (example/vite.config.ts) that Sandpack's bundler can't provide.
// The address bar tracks the shown demo as ?demo=<page>.
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SandpackCodeEditor, SandpackProvider, useSandpack, type CodeEditorRef } from '@codesandbox/sandpack-react'
import { EditorView } from '@codemirror/view'
import { EditorSelection, EditorState } from '@codemirror/state'
import { definitionAt, listDemos, loadGraph, localDeps, VARIANTS, type Location, type Variant } from './source'

// Every source the viewer can show, as lazy raw-text imports keyed by repo-rooted path.
const raw = {
  ...import.meta.glob<string>(
    [
      '../**/*.{ts,tsx,html}',
      '!../viewer/**',
      '!../**/*.test.ts',
      '!../vite.config.ts',
      '!../env.d.ts',
      '!../dist/**',
      '!../public/**'
    ],
    { query: '?raw', import: 'default' }
  ),
  ...import.meta.glob<string>('../../packages/*/src/**/*.{ts,tsx}', { query: '?raw', import: 'default' })
}
const loaders = new Map(
  Object.entries(raw).map(([k, load]) => [k.startsWith('../../') ? k.slice(5) : `/example${k.slice(2)}`, load])
)
const has = (path: string) => loaders.has(path)
const load = (path: string) => loaders.get(path)?.() ?? Promise.resolve('')

const demos = listDemos([...loaders.keys()].filter((p) => p.endsWith('.html')).map((p) => p.slice('/example/'.length)))
const packages = [...new Set(demos.map((d) => d.pkg))]
const LABEL: Record<Variant, string> = { vanilla: 'three.js', react: 'React Three Fiber' }
const demoOf = (page: string) => demos.find((d) => d.vanilla === page || d.react === page)
const pageFromUrl = () => {
  const page = new URLSearchParams(location.search).get('demo') ?? ''
  return demoOf(page) ? page : (demos.find((d) => d.pkg === 'grass')?.vanilla ?? demos[0]?.vanilla ?? '')
}

// Pane widths as fractions: the sources' share of the window, and the file tree's share of the sources (half, so it
// starts as wide as the editor). Dragging a divider changes them; they persist per browser.
type Layout = { src: number; tree: number }
const LAYOUT_KEY = 'threejs-worldgen.viewer.layout'
const loadLayout = (): Layout => {
  try {
    return { src: 0.5, tree: 0.5, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') }
  } catch {
    return { src: 0.5, tree: 0.5 }
  }
}

function App() {
  const [page, setPage] = useState(pageFromUrl)
  const [layout, setLayout] = useState(loadLayout)
  const resize = (key: keyof Layout) => (f: number) =>
    setLayout((l) => {
      const next = { ...l, [key]: f }
      try {
        localStorage.setItem(LAYOUT_KEY, JSON.stringify(next))
      } catch {} // private mode: the layout just won't persist
      return next
    })
  const [files, setFiles] = useState<Map<string, string>>()
  const demo = demoOf(page)
  // The demo's viewport size, shown in the tab bar while resizing.
  const frame = useRef<HTMLIFrameElement>(null)
  const [size, setSize] = useState('')
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize(`${el.clientWidth} × ${el.clientHeight}`))
    ro.observe(el)
    return () => ro.disconnect()
  }, [page])
  const variant: Variant = demo?.react === page ? 'react' : 'vanilla'
  const show = (next: string | undefined) => {
    if (!next || next === page) return
    setPage(next)
    history.pushState(null, '', `?demo=${next}`)
  }

  useEffect(() => {
    const onPop = () => setPage(pageFromUrl())
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => {
    document.title = `${demo ? `${demo.name} (${LABEL[variant]})` : 'demo viewer'} · threejs-worldgen viewer`
    let live = true
    setFiles(undefined)
    loadGraph(`/example/${page}`, has, load).then((f) => live && setFiles(f))
    return () => {
      live = false
    }
  }, [page])

  // A link inside the demo that opens another demo page: follow it, so the address bar matches the iframe.
  const onFrameLoad = (e: React.SyntheticEvent<HTMLIFrameElement>) => {
    const base = new URL('.', location.href).href
    let href = ''
    try {
      href = e.currentTarget.contentWindow?.location.href ?? ''
    } catch {} // a cross-origin page (or the browser's error page) keeps the current demo
    const next = href.startsWith(base) ? href.slice(base.length).split(/[?#]/)[0] : ''
    if (demoOf(next)) show(next)
  }

  const pkgDemos = demos.filter((d) => d.pkg === demo?.pkg)
  const pick = (d = demo) => d?.[variant] ?? d?.vanilla ?? d?.react
  return (
    <div className="viewer">
      <header>
        <b>threejs-worldgen</b>
        <label>
          Package{' '}
          <select value={demo?.pkg} onChange={(e) => show(pick(demos.find((d) => d.pkg === e.target.value)))}>
            {packages.map((p) => (
              <option key={p} value={p}>{`threejs-${p}`}</option>
            ))}
          </select>
        </label>
        {pkgDemos.length > 1 && (
          <label>
            Demo{' '}
            <select value={demo?.name} onChange={(e) => show(pick(pkgDemos.find((d) => d.name === e.target.value)))}>
              {pkgDemos.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="spacer" />
        <a href="demos.html">All demos</a>
      </header>
      <main style={{ '--src': `${layout.src * 100}%`, '--tree': `${layout.tree * 100}%` } as React.CSSProperties}>
        {files ? (
          <SandpackProvider
            key={page}
            className="sources"
            theme="dark"
            files={Object.fromEntries(files)}
            options={{ activeFile: entryOf(page, files), visibleFiles: [`/example/${page}`, entryOf(page, files)] }}
          >
            <Explorer files={files} pkg={demo?.pkg} />
            <Splitter label="Resize file tree" value={layout.tree} onChange={resize('tree')} />
            <Editor files={files} />
          </SandpackProvider>
        ) : (
          <div className="loading">Loading sources…</div>
        )}
        <Splitter label="Resize demo" value={layout.src} onChange={resize('src')} />
        <section className="preview">
          <nav className="tabs">
            {VARIANTS.map((v) => (
              <button
                key={v}
                type="button"
                className={v === variant ? 'on' : ''}
                disabled={!demo?.[v]}
                onClick={() => show(demo?.[v])}
              >
                {LABEL[v]}
              </button>
            ))}
            <span className="spacer" />
            <span className="size">{size}</span>
            <a href={page} target="_blank" rel="noreferrer">
              Open ↗
            </a>
          </nav>
          <iframe
            ref={frame}
            key={page}
            src={page}
            title={demo?.name ?? 'demo'}
            allow="fullscreen; xr-spatial-tracking"
            onLoad={onFrameLoad}
          />
        </section>
      </main>
    </div>
  )
}

/**
 * A vertical divider that sets the width of the pane before it as a fraction of its parent: drag it, or focus it and
 * use the arrow keys. The iframe ignores the pointer while dragging so it can't swallow the moves.
 */
function Splitter({ label, value, onChange }: { label: string; value: number; onChange: (f: number) => void }) {
  const clamp = (f: number) => Math.min(0.85, Math.max(0.15, f))
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const box = el.parentElement?.getBoundingClientRect()
    if (!box || e.button !== 0) return
    el.setPointerCapture(e.pointerId)
    document.body.classList.add('dragging')
    const move = (m: PointerEvent) => onChange(clamp((m.clientX - box.left) / box.width))
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      document.body.classList.remove('dragging')
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const key = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key]
    if (!step) return
    e.preventDefault()
    onChange(clamp(value + step))
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: <hr> can't be a focusable, draggable window splitter
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(value * 100)}
      aria-valuemin={15}
      aria-valuemax={85}
      tabIndex={0}
      onPointerDown={drag}
      onKeyDown={key}
    />
  )
}

/** The script a demo page runs (its source tab), or the page itself. */
const entryOf = (page: string, files: Map<string, string>) => {
  const html = `/example/${page}`
  return localDeps(html, files.get(html) ?? '', (p) => files.has(p))[0] ?? html
}

/** The Sandpack editor, read-only, with ctrl/cmd+click go-to-definition across `files`. */
function Editor({ files }: { files: Map<string, string> }) {
  const { sandpack } = useSandpack()
  const editor = useRef<CodeEditorRef>(null)
  const [ctrl, setCtrl] = useState(false)
  const [jump, setJump] = useState<Location>()
  // The click handler is built once (a new extensions array would rebuild the editor), so it reads these through a ref.
  const now = useRef({ files, active: sandpack.activeFile, openFile: sandpack.openFile })
  now.current = { files, active: sandpack.activeFile, openFile: sandpack.openFile }

  const extensions = useMemo(
    () => [
      // Read-only through CodeMirror rather than Sandpack's readOnly, which swaps the editor for a static <pre>.
      EditorState.readOnly.of(true),
      EditorView.domEventHandlers({
        mousedown(e, view) {
          if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY })
          const loc = pos == null ? undefined : definitionAt(now.current.files, now.current.active, pos)
          if (!loc) return false
          e.preventDefault()
          if (loc.path !== now.current.active) now.current.openFile(loc.path)
          setJump({ ...loc })
          return true
        }
      })
    ],
    []
  )

  // Select the jump target once the editor shows its file. Sandpack builds a fresh CodeMirror view a frame or two
  // after a file switch, so this keeps applying to whichever view is live for half a second.
  useEffect(() => {
    if (!jump) return
    const code = files.get(jump.path) ?? ''
    const word = /^[\w$]*/.exec(code.slice(jump.offset))?.[0].length ?? 0
    let frame = 0
    let frames = 0
    let done: EditorView | undefined
    const reveal = () => {
      const view = editor.current?.getCodemirror()
      if (view && view !== done && view.dom.isConnected && view.state.doc.length === code.length) {
        done = view
        view.dispatch({
          selection: EditorSelection.single(jump.offset, jump.offset + word),
          effects: EditorView.scrollIntoView(jump.offset, { y: 'center' })
        })
        view.focus()
      }
      if (++frames < 30) frame = requestAnimationFrame(reveal)
    }
    reveal()
    return () => cancelAnimationFrame(frame)
  }, [jump, files])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => setCtrl(e.ctrlKey || e.metaKey)
    const off = () => setCtrl(false)
    addEventListener('keydown', onKey)
    addEventListener('keyup', onKey)
    addEventListener('blur', off)
    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener('keyup', onKey)
      removeEventListener('blur', off)
    }
  }, [])

  return (
    <div className={`editor${ctrl ? ' ctrl' : ''}`} title="Ctrl/Cmd+click a name to open its definition">
      <SandpackCodeEditor
        ref={editor}
        showTabs
        closableTabs
        showLineNumbers
        initMode="immediate"
        extensions={extensions}
      />
    </div>
  )
}

type TreeNode = { name: string; path: string; children?: TreeNode[] }

/** Paths -> a folder tree, folders first, each level sorted by name. */
function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] }
  for (const path of paths) {
    let node = root
    const parts = path.split('/').slice(1)
    parts.forEach((name, i) => {
      const sub = `${node.path}/${name}`
      let next = node.children?.find((c) => c.name === name)
      if (!next) {
        next = i === parts.length - 1 ? { name, path: sub } : { name, path: sub, children: [] }
        node.children?.push(next)
      }
      node = next
    })
  }
  const sort = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name))
      .map((n) => (n.children ? { ...n, children: sort(n.children) } : n))
  return sort(root.children ?? [])
}
const ancestors = (path: string) =>
  path
    .split('/')
    .slice(1, -1)
    .map((_, i, a) => `/${a.slice(0, i + 1).join('/')}`)

/** VS Code style explorer: chevrons, folder and file-type icons, the open file highlighted and revealed. */
function Explorer({ files, pkg }: { files: Map<string, string>; pkg?: string }) {
  const { sandpack } = useSandpack()
  const active = sandpack.activeFile
  const tree = useMemo(() => buildTree([...files.keys()]), [files])
  // Open on the active file and the demoed package's src/.
  const [open, setOpen] = useState(
    () => new Set([...ancestors(active), ...(pkg ? ancestors(`/packages/${pkg}/src/index.ts`) : [])])
  )
  useEffect(() => {
    setOpen((o) => new Set([...o, ...ancestors(active)]))
  }, [active])
  const activeRow = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' })
  }, [active, open])
  const toggle = (path: string) =>
    setOpen((o) => {
      const next = new Set(o)
      if (!next.delete(path)) next.add(path)
      return next
    })

  const rows = (nodes: TreeNode[], depth: number): React.ReactNode =>
    nodes.map((n) => {
      const isOpen = open.has(n.path)
      const pad = { paddingLeft: 8 + depth * 12 }
      return n.children ? (
        <li key={n.path}>
          <button type="button" className="row" style={pad} aria-expanded={isOpen} onClick={() => toggle(n.path)}>
            <span className={`chevron${isOpen ? ' open' : ''}`}>›</span>
            <FolderIcon open={isOpen} />
            <span className="name">{n.name}</span>
          </button>
          {isOpen && <ul>{rows(n.children, depth + 1)}</ul>}
        </li>
      ) : (
        <li key={n.path}>
          <button
            type="button"
            ref={n.path === active ? activeRow : undefined}
            className={`row${n.path === active ? ' active' : ''}`}
            style={pad}
            aria-current={n.path === active ? 'true' : undefined}
            onClick={() => sandpack.openFile(n.path)}
          >
            <span className="chevron" />
            <FileIcon name={n.name} />
            <span className="name">{n.name}</span>
          </button>
        </li>
      )
    })

  return (
    <nav className="tree" aria-label="Source files">
      <div className="title">Explorer</div>
      <ul>{rows(tree, 0)}</ul>
    </nav>
  )
}

function FolderIcon({ open }: { open: boolean }) {
  return (
    <span className="icon">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {open ? (
          <path fill="#dcb67a" d="M1.5 3h4l1.5 1.5h6.5v2H4.2L1.5 13V3Zm2.9 4.5h11.1L13 13H1.5l2.9-5.5Z" />
        ) : (
          <path fill="#c09553" d="M1.5 3h4l1.5 1.5h7.5V13h-13V3Z" />
        )}
      </svg>
    </span>
  )
}

function FileIcon({ name }: { name: string }) {
  if (name.endsWith('.tsx'))
    return (
      <span className="icon">
        <svg viewBox="-12 -12 24 24" aria-hidden="true">
          <circle r="2" fill="#61dafb" />
          <g fill="none" stroke="#61dafb" strokeWidth="1.2">
            <ellipse rx="10" ry="4" />
            <ellipse rx="10" ry="4" transform="rotate(60)" />
            <ellipse rx="10" ry="4" transform="rotate(120)" />
          </g>
        </svg>
      </span>
    )
  if (name.endsWith('.ts')) return <span className="icon ts">TS</span>
  if (name.endsWith('.html')) return <span className="icon html">{'<>'}</span>
  return <span className="icon file">▤</span>
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>
)
