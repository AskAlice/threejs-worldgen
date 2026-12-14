# 154: Gallery renderer hangs or crashes after framing the overview

**Status:** in-progress
**Blocked by:** None (can start immediately)

Since about 2026-12-14 03:00 (main at `a0a30645` and later), the worldgen gallery (vanilla and R3F, WebGPU and WebGL)
often stops producing frames, or its renderer crashes, in headless Chrome on the shared NVIDIA machine.

- [145](145-gallery-slower-when-nothing-uploads-per-frame.md)'s probe, 1512×982 @2 WebGPU, `gallery.html?seed=7&clean&shot=gate`:
  - `frameOverview(true)` returns in 3 ms, and a `setTimeout(0)` still fires 31 ms later.
  - Within the next 20 s the renderer's main thread blocks so hard that CDP `Profiler.stop` times out after 120 s.
    That is a native wait on the GPU process.
  - Every fps run that framed the overview timed out (two batches, 9 runs each, `b10`/`b11` in the coordinator's
    `shots/fix-145/`).
  - The same page without the overview kept rendering (450 frames in 20 s).
  - Console: `A valid external Instance reference no longer exists.` once; otherwise only a 404 and a TSL
    "normal not found" warning.
  - No NVIDIA Xid in the kernel log, driver matches nvidia-utils (620.85.02), no Chrome in D state, no OOM kill.
- Other agents' gate runs in the same hours show it too, with `page crashed` on gallery views:
  - forest-116 `gate-r10` (08:13): gallery overview, hills, 1km and focus, WebGPU and WebGL.
  - forest-128 `gate-ab` (07:15, 07:27): gallery 1km and hills.
  - [126](126-edge-riparian-dry-flora.md)'s gate also saw a gallery-r3f `page crashed`.
- The machine was at load 50–150 on 48 cores the whole time (a VM, Rust builds and CI runners from other projects), so
  load may be part of it. On main at `d5d837b0` (load 15–40) the same probe measured the gallery overview without a
  single hang over ~9 batches.

Changes to the gallery between those two points: `f384650a` (tree presets: seed 7 now opens with different exhibits),
`26e11abb` (cover density), `14a5a432` (grass gated by height over the sphere), `46aa0760` (globe heights).

## Acceptance

- [ ] Reproduced at a quiet load (< 30), or shown to need the load
- [ ] Cause found: what the GPU process is doing while the renderer waits (Chrome trace of the GPU process)
- [ ] Gallery overview, hills, 1km and focus run the gate without a hang or crash, vanilla and R3F, both backends

## Comments
- **2026-12-14** — Triaged by the forest coordinator; priority, since it fails gallery views in the gates of 116 and
  128. The last good probe (`d5d837b0`) and the first bad main (`a0a30645`) differ by six code commits (`git log
  d5d837b0..a0a30645 -- example packages`): `f384650a`, `cd572bdf`, `26e11abb`, `14a5a432`, `757df24e`, `46aa0760`.
  Bisect those at a quiet load before blaming the load. Also gone since 08:40: a headless Chrome the coordinator leaked
  at ~19:30 on 2026-12-13 (an orphaned `demo-shot.mjs` child, ~120 % CPU, GPU process with one recent crash); it
  showed an error page, not WebGPU, but it shared the GPU the whole time. Claimed; a delegated agent is on it.

