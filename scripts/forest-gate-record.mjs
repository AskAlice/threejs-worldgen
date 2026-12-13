// What `forest-gate.mjs --record` writes (common 143), kept apart from the gate so `npm test` can import it without a GPU.

/**
 * The baseline views after a record run: `prev` (the baseline's views) with each measured view replaced by its passes
 * merged, keeping the better fps and the worse main thread, upload and GPU memory, so the next run's noise (the gallery
 * switches between about 460 and 800 KB of upload per frame) stays inside the tolerance. Passes measured while the
 * 1-minute load was at or above `busyLoad` are dropped; a view with no other pass keeps its `prev` entry (or none) and
 * is listed in `skipped` with the loads it was measured at.
 */
export function recordViews(prev, results, busyLoad) {
  const views = { ...prev }
  const skipped = []
  const passes = Map.groupBy(
    results.filter((r) => r.fps != null),
    (r) => r.key
  )
  for (const [key, runs] of passes) {
    const calm = runs.filter((r) => r.load < busyLoad)
    if (!calm.length) {
      skipped.push({ key, loads: runs.map((r) => r.load), kept: key in views })
      continue
    }
    const worst = (k) => {
      const v = calm.map((r) => r[k]).filter((x) => x != null)
      return v.length ? Math.max(...v) : null
    }
    views[key] = {
      fps: Math.max(...calm.map((r) => r.fps)),
      mainMs: worst('mainMs'),
      uploadKB: worst('uploadKB'),
      gpuMB: worst('gpuMB'),
      errors: Math.max(...calm.map((r) => r.errors?.length ?? 0))
    }
  }
  return { views, skipped }
}
