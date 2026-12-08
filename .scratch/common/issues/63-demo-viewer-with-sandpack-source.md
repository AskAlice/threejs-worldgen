# 63: Demo viewer: switch demos and variants beside a Sandpack source editor

**Status:** in-progress
**Blocked by:** none
**Found:** 2026-12-08, user request
**Files:** `example/viewer.html`, `example/viewer/viewer.tsx`, `example/viewer/source.ts`, `example/viewer-source.test.ts`, `example/demos.html`, `landing/seo.mjs`, `landing/readme-cards.mjs`

## Problem

Each demo is a separate page. Switching to another demo means going back to `demos.html`, and the only way to read a demo's source or the package code it calls is on GitHub.

## Design

- `example/viewer.html?demo=<page>` has a package dropdown and a demo dropdown (shown when the package has more than one demo). Tabs above the iframe pick the three.js or React Three Fiber variant. The address bar follows the demo in the iframe, and back/forward work.
- The source pane is a Sandpack `SandpackProvider` with `SandpackCodeEditor` next to a custom VS Code style explorer (chevrons, folder and file-type icons, the open file highlighted and revealed). It holds the demo's whole local import graph: the page, its script, `example/shared/` and every package `src/` file it reaches, loaded lazily through `import.meta.glob('?raw')`.
- Ctrl/Cmd+click on an imported name follows re-exports to the declaration. It also works on `ns.name`, on an import path and on local declarations.
- The demo runs in an iframe served by Vite, not in Sandpack's bundler. The demos need WebGPU, `?worker` imports, the package aliases in `example/vite.config.ts` and about 3.4 MB of package source, which the hosted bundler can't provide.

## Acceptance

- [x] Package and demo dropdowns, plus a three.js / R3F tab bar above the iframe; switching a tab opens that variant's source
- [x] `?demo=` updates with the loaded demo; a link inside the iframe to another demo is followed
- [x] Explorer with hierarchy, folder toggles and file icons; the demoed package's `src/` starts expanded
- [x] Ctrl/Cmd+click goes to the definition across package files (`example/viewer-source.test.ts`)
- [x] `demos.html` cards open the viewer; the landing build excludes `viewer.html` from the demo map and gives it SEO tags
- [x] File tree and editor start at equal width. Draggable, keyboard-focusable dividers (tree | editor, sources | demo) resize them and the demo's viewport. The tab bar shows the iframe size, and widths persist per browser.
- [ ] Checked by hand in a real GPU browser with the iframe demos running (headless Chromium lost the GPU, so the automated check blocked the iframe)

## Comments

- 2026-12-08: Sandpack's `readOnly` swaps CodeMirror for a static `<pre>`, so read-only comes from `EditorState.readOnly` instead. Sandpack also builds a new view a frame or two after a file switch, so the jump reapplies to the live view for 30 frames. Verified against the dev server and a static `vite build`.
- 2026-12-08: User asked for the file list and editor to be the same width and resizable, so the demo can render at a larger or smaller viewport. Added two `role=separator` splitters (pointer drag with capture, arrow keys, clamped to 15–85%). The iframe gets `pointer-events: none` while dragging. Layout is kept in localStorage under `threejs-worldgen.viewer.layout`. Splitters are hidden in the stacked layout under 900px.
- 2026-12-08: Merged to main at the user's request. The real-GPU hand check is still open.
