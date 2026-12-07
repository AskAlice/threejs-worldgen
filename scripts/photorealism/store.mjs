// Persistent per-package AND per-screenshot photorealism review & suggestion backlog store.
// Stored under `.scratch/photorealism/packages/<pkg>/` so subsequent review passes on any package
// or demo URL append scores and suggestions to the exact same package & screenshot records.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { SHOT_CATALOG } from './catalog.mjs'
import { computeScore, SUGGESTION_CATEGORIES } from './rubric.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
export const DEFAULT_STORE_ROOT = join(ROOT, '.scratch/photorealism')

/** Safe filename slug for a `shotId` (e.g. `city/fg-town-street` -> `fg-town-street`). */
export function shotFileSlug(shotId, pkg) {
  const prefix = `${pkg}/`
  const rest = shotId.startsWith(prefix) ? shotId.slice(prefix.length) : shotId
  return rest.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-|-$/g, '') || 'shot'
}

/** Deterministic suggestion ID keyed by screenshot + target files + normalized title. */
export function makeSuggestionId(shotId, targetFiles, title) {
  const filesKey = [...new Set((targetFiles ?? []).map((f) => String(f).trim()).filter(Boolean))].sort().join(',')
  const normTitle = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  const hash = createHash('sha1').update(`${shotId}|${filesKey}|${normTitle}`).digest('hex').slice(0, 10)
  const pkgSlug = shotId.split('/')[0].replace(/[^a-z0-9]+/gi, '')
  return `sugg-${pkgSlug}-${hash}`
}

function readJson(path, fallback) {
  if (!existsSync(path)) return fallback
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

export function packageDir(storeRoot, pkg) {
  return join(storeRoot, 'packages', pkg)
}

export function screenshotRecordPath(storeRoot, pkg, shotId) {
  return join(packageDir(storeRoot, pkg), 'screenshots', `${shotFileSlug(shotId, pkg)}.json`)
}

export function packageHistoryPath(storeRoot, pkg) {
  return join(packageDir(storeRoot, pkg), 'history.json')
}

function normalizeModelId(modelId) {
  const m = String(modelId ?? '')
    .trim()
    .toLowerCase()
  if (m.includes('fable')) return 'claude-fable-5-2'
  if (m.includes('neon')) return 'gemini-4-neon'
  return String(modelId ?? 'unknown').trim()
}

function normalizeSuggestion(raw, shotId, roundId, modelId, timestamp) {
  const category = SUGGESTION_CATEGORIES.includes(raw.category) ? raw.category : 'other'
  const targetFiles = [...new Set((raw.targetFiles ?? []).map((f) => String(f).trim()).filter(Boolean))].sort()
  const id = raw.id || makeSuggestionId(shotId, targetFiles, raw.title)
  return {
    id,
    shotId,
    title: String(raw.title ?? '').trim(),
    category,
    targetFiles: targetFiles.length ? targetFiles : [`packages/${shotId.split('/')[0]}/src/index.ts`],
    description: String(raw.description ?? '').trim(),
    codebaseChange: String(raw.codebaseChange ?? '').trim(),
    expectedBenefit: Math.max(1, Math.min(10, Number(raw.expectedBenefit) || 5)),
    effort: Math.max(1, Math.min(5, Number(raw.effort) || 3)),
    proposedByModels: [modelId],
    firstSeenRound: roundId,
    lastSeenRound: roundId,
    lastUpdated: timestamp,
    seenCount: 1,
    status: 'open',
    rank: null,
    fileGroup: null,
    implementedInCommit: null
  }
}

function findShotMeta(shotId, extraShotMeta) {
  return (
    extraShotMeta?.get(shotId) ??
    SHOT_CATALOG.find((s) => s.shotId === shotId) ?? {
      shotId,
      pkg: shotId.split('/')[0] || 'unknown',
      scene: '',
      url: '',
      kind: 'foreground',
      subject: '',
      sourceFiles: []
    }
  )
}

/**
 * Ingest an array of structured model reviews for a given `roundId` and `modelId`
 * into the persistent per-package & per-screenshot store, merging cleanly with any existing rounds/suggestions.
 */
export function ingestReviews({
  storeRoot = DEFAULT_STORE_ROOT,
  roundId,
  modelId,
  reviews,
  shotMetaMap,
  timestamp = new Date().toISOString()
}) {
  const normModel = normalizeModelId(modelId)
  const touchedPkgs = new Set()
  const results = []

  for (const rawReview of reviews) {
    const shotId = rawReview?.shotId
    if (!shotId) continue
    const meta = findShotMeta(shotId, shotMetaMap)
    const pkg = meta.pkg || shotId.split('/')[0]
    touchedPkgs.add(pkg)

    const scored = computeScore(rawReview)
    const recPath = screenshotRecordPath(storeRoot, pkg, shotId)
    const record = readJson(recPath, {
      shotId,
      pkg,
      scene: meta.scene,
      url: meta.url,
      kind: meta.kind,
      subject: meta.subject,
      sourceFiles: meta.sourceFiles ?? [],
      latestRoundId: roundId,
      latestScoreOutOf50: scored.scoreOutOf50,
      latestByModel: {},
      rounds: [],
      suggestions: []
    })

    record.scene = record.scene || meta.scene
    record.url = record.url || meta.url
    record.subject = record.subject || meta.subject
    if (meta.sourceFiles?.length) record.sourceFiles = meta.sourceFiles

    let roundEntry = record.rounds.find((r) => r.roundId === roundId)
    if (!roundEntry) {
      roundEntry = {
        roundId,
        timestamp,
        imagePath: rawReview.imagePath ?? meta.imagePath ?? null,
        reviewsByModel: {}
      }
      record.rounds.push(roundEntry)
    } else if (rawReview.imagePath && !roundEntry.imagePath) {
      roundEntry.imagePath = rawReview.imagePath
    }

    const modelReview = {
      model: normModel,
      timestamp,
      scoreOutOf50: scored.scoreOutOf50,
      maxScore: scored.maxScore,
      percent: scored.percent,
      questions: scored.questions,
      specificQuestions: Array.isArray(rawReview.specificQuestions) ? rawReview.specificQuestions : [],
      summary: String(rawReview.summary ?? ''),
      defectsObserved: Array.isArray(rawReview.defectsObserved) ? rawReview.defectsObserved : []
    }
    roundEntry.reviewsByModel[normModel] = modelReview
    record.latestByModel[normModel] = {
      roundId,
      scoreOutOf50: scored.scoreOutOf50,
      percent: scored.percent,
      timestamp
    }

    // Update latest combined score across models for this round
    const roundScores = Object.values(roundEntry.reviewsByModel).map((r) => r.scoreOutOf50)
    const roundAvg = Math.round((roundScores.reduce((a, b) => a + b, 0) / Math.max(1, roundScores.length)) * 10) / 10
    roundEntry.averageScoreOutOf50 = roundAvg
    record.latestRoundId = roundId
    record.latestScoreOutOf50 = roundAvg

    // Merge suggestions onto this exact screenshot record (appending new, refreshing recurring ones)
    for (const rawSugg of rawReview.suggestions ?? []) {
      const candidate = normalizeSuggestion(rawSugg, shotId, roundId, normModel, timestamp)
      const existing = record.suggestions.find((s) => s.id === candidate.id)
      if (existing) {
        if (!existing.proposedByModels.includes(normModel)) existing.proposedByModels.push(normModel)
        existing.lastSeenRound = roundId
        existing.lastUpdated = timestamp
        existing.seenCount += 1
        existing.expectedBenefit = Math.max(existing.expectedBenefit, candidate.expectedBenefit)
        if (candidate.codebaseChange.length > existing.codebaseChange.length) {
          existing.codebaseChange = candidate.codebaseChange
        }
        if (candidate.description.length > existing.description.length) {
          existing.description = candidate.description
        }
        if (existing.status === 'done' && roundId !== existing.implementedInRound) {
          // Keep recurring findings flagged in the notes without silently erasing completion history
          existing.reopenedInRound = roundId
        }
      } else {
        record.suggestions.push(candidate)
      }
    }

    writeJson(recPath, record)
    results.push({ shotId, pkg, scoreOutOf50: scored.scoreOutOf50, roundAvg, path: recPath })
  }

  // Refresh per-package history ledger
  for (const pkg of touchedPkgs) {
    updatePackageHistory(storeRoot, pkg)
  }

  return results
}

/** Recompute `<storeRoot>/packages/<pkg>/history.json` from all screenshot records in that package. */
export function updatePackageHistory(storeRoot = DEFAULT_STORE_ROOT, pkg) {
  const shotsDir = join(packageDir(storeRoot, pkg), 'screenshots')
  const files = existsSync(shotsDir)
    ? readdirSync(shotsDir)
        .filter((f) => f.endsWith('.json'))
        .sort()
    : []
  const records = files.map((f) => readJson(join(shotsDir, f), null)).filter(Boolean)

  const roundMap = new Map()
  for (const rec of records) {
    for (const r of rec.rounds ?? []) {
      let agg = roundMap.get(r.roundId)
      if (!agg) {
        agg = { roundId: r.roundId, timestamp: r.timestamp, shotCount: 0, scores: [], byModel: {} }
        roundMap.set(r.roundId, agg)
      }
      agg.shotCount += 1
      if (typeof r.averageScoreOutOf50 === 'number') agg.scores.push(r.averageScoreOutOf50)
      for (const [m, mr] of Object.entries(r.reviewsByModel ?? {})) {
        if (!agg.byModel[m]) agg.byModel[m] = []
        agg.byModel[m].push(mr.scoreOutOf50)
      }
    }
  }

  const rounds = [...roundMap.values()].map((r) => {
    const avg = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null)
    return {
      roundId: r.roundId,
      timestamp: r.timestamp,
      shotCount: r.shotCount,
      averageScoreOutOf50: avg(r.scores),
      averageByModel: Object.fromEntries(Object.entries(r.byModel).map(([m, arr]) => [m, avg(arr)]))
    }
  })

  const openSuggestions = records.reduce(
    (sum, rec) => sum + (rec.suggestions ?? []).filter((s) => s.status !== 'done').length,
    0
  )
  const doneSuggestions = records.reduce(
    (sum, rec) => sum + (rec.suggestions ?? []).filter((s) => s.status === 'done').length,
    0
  )

  const history = {
    pkg,
    updatedAt: new Date().toISOString(),
    screenshots: records.map((rec) => ({
      shotId: rec.shotId,
      file: `screenshots/${shotFileSlug(rec.shotId, pkg)}.json`,
      latestRoundId: rec.latestRoundId,
      latestScoreOutOf50: rec.latestScoreOutOf50,
      openSuggestions: (rec.suggestions ?? []).filter((s) => s.status !== 'done').length
    })),
    rounds,
    totals: { openSuggestions, doneSuggestions }
  }
  writeJson(packageHistoryPath(storeRoot, pkg), history)
  return history
}

/** Mark specific suggestion IDs (or merged group member IDs) as `done` inside their per-screenshot records. */
export function markSuggestionsDone({
  storeRoot = DEFAULT_STORE_ROOT,
  pkg = 'all',
  ids,
  commit = null,
  status = 'done',
  roundId = null
}) {
  const wanted = new Set(ids)
  const pkgRoot = join(storeRoot, 'packages')
  if (!existsSync(pkgRoot)) return []
  const pkgs = pkg === 'all' ? readdirSync(pkgRoot) : [pkg]
  const updated = []

  for (const p of pkgs) {
    const shotsDir = join(pkgRoot, p, 'screenshots')
    if (!existsSync(shotsDir)) continue
    let pkgChanged = false
    for (const f of readdirSync(shotsDir)) {
      if (!f.endsWith('.json')) continue
      const full = join(shotsDir, f)
      const rec = readJson(full, null)
      if (!rec) continue
      let changed = false
      for (const s of rec.suggestions ?? []) {
        if (wanted.has(s.id) || (s.mergedIntoId && wanted.has(s.mergedIntoId))) {
          s.status = status
          if (commit) s.implementedInCommit = commit
          if (roundId) s.implementedInRound = roundId
          s.lastUpdated = new Date().toISOString()
          changed = true
          updated.push({ pkg: p, shotId: rec.shotId, id: s.id, status })
        }
      }
      if (changed) {
        writeJson(full, rec)
        pkgChanged = true
      }
    }
    if (pkgChanged) updatePackageHistory(storeRoot, p)
  }
  return updated
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const cmd = args[0]
  const flag = (name, def = null) => {
    const idx = args.indexOf(`--${name}`)
    return idx !== -1 ? args[idx + 1] : def
  }
  const storeRoot = flag('store', DEFAULT_STORE_ROOT)

  if (cmd === 'ingest') {
    const inputPath = flag('input')
    const roundId = flag('round', 'round-001')
    const modelId = flag('model', 'gemini-4-neon')
    const manifestPath = flag('manifest')
    if (!inputPath) {
      console.error(
        'Usage: store.mjs ingest --input <reviews.json> --round <id> --model <name> [--manifest <capture.json>]'
      )
      process.exit(1)
    }
    const raw = JSON.parse(readFileSync(inputPath, 'utf8'))
    const reviews = Array.isArray(raw) ? raw : (raw.reviews ?? [])
    const shotMetaMap = new Map()
    if (manifestPath && existsSync(manifestPath)) {
      const man = JSON.parse(readFileSync(manifestPath, 'utf8'))
      for (const s of man.shots ?? []) shotMetaMap.set(s.shotId, s)
    }
    const res = ingestReviews({ storeRoot, roundId, modelId, reviews, shotMetaMap })
    console.log(`store ingest: updated ${res.length} screenshot record(s) for model=${modelId} round=${roundId}`)
  } else if (cmd === 'mark-done') {
    const pkg = flag('package', 'all')
    const idsCsv = flag('ids', '')
    const commit = flag('commit', null)
    const roundId = flag('round', null)
    const ids = idsCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const res = markSuggestionsDone({ storeRoot, pkg, ids, commit, roundId })
    console.log(`store mark-done: updated ${res.length} suggestion(s)`)
  } else {
    console.error('Unknown command. Use `ingest` or `mark-done`.')
    process.exit(1)
  }
}
