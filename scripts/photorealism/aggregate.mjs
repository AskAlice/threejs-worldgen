// Aggregates per-screenshot reviews across models, applies global benefit rankings, keeps all lower-ranked
// suggestions organized on their screenshot records, and groups top suggestions by modified files
// into disjoint parallel-agent work packages (union-find on `targetFiles`).
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { DEFAULT_STORE_ROOT, packageDir, updatePackageHistory } from './store.mjs'
import { RUBRIC_QUESTIONS } from './rubric.mjs'

function readJson(path, fallback) {
  if (!existsSync(path)) return fallback
  return JSON.parse(readFileSync(path, 'utf8'))
}

function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

export function loadScreenshotRecords(storeRoot = DEFAULT_STORE_ROOT, pkg = 'all') {
  const pkgRoot = join(storeRoot, 'packages')
  if (!existsSync(pkgRoot)) return []
  const pkgs = pkg === 'all' ? readdirSync(pkgRoot).sort() : [pkg]
  const records = []
  for (const p of pkgs) {
    const shotsDir = join(packageDir(storeRoot, p), 'screenshots')
    if (!existsSync(shotsDir)) continue
    for (const f of readdirSync(shotsDir).sort()) {
      if (!f.endsWith('.json')) continue
      const rec = readJson(join(shotsDir, f), null)
      if (rec) records.push({ ...rec, _recordPath: join(shotsDir, f) })
    }
  }
  return records
}

/**
 * Group ranked suggestions into conflict-free parallel work groups using union-find over `targetFiles`:
 * any two suggestions that share a modified file are placed into the same work group so parallel
 * agents never collide on file writes.
 */
export function groupSuggestionsByFile(suggestions) {
  const n = suggestions.length
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])))
  const union = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }

  const byFile = new Map()
  for (let i = 0; i < n; i++) {
    for (const rawFile of suggestions[i].targetFiles ?? []) {
      const f = String(rawFile).trim().replace(/^\.\//, '')
      if (!f) continue
      const prev = byFile.get(f)
      if (prev === undefined) byFile.set(f, i)
      else union(prev, i)
    }
  }

  const groupsMap = new Map()
  for (let i = 0; i < n; i++) {
    const root = find(i)
    let g = groupsMap.get(root)
    if (!g) {
      g = { indices: [], files: new Set(), pkgSet: new Set() }
      groupsMap.set(root, g)
    }
    g.indices.push(i)
    for (const f of suggestions[i].targetFiles ?? []) g.files.add(String(f).trim().replace(/^\.\//, ''))
    for (const shotId of suggestions[i].affectedShotIds ?? [suggestions[i].shotId]) {
      g.pkgSet.add(String(shotId).split('/')[0])
    }
  }

  const groups = [...groupsMap.values()].map((g, idx) => {
    const items = g.indices.map((i) => suggestions[i]).sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999))
    const files = [...g.files].sort()
    const pkgs = [...g.pkgSet].sort()
    const primaryPkg = pkgs[0] || 'repo'
    const slug = `group-${String(idx + 1).padStart(2, '0')}-${primaryPkg}-${createHash('sha1').update(files.join(',')).digest('hex').slice(0, 6)}`
    return {
      groupId: slug,
      packages: pkgs,
      targetFiles: files,
      topRank: Math.min(...items.map((x) => x.rank ?? 9999)),
      suggestionIds: items.flatMap((x) => x.memberSuggestionIds ?? [x.id]),
      suggestions: items
    }
  })

  groups.sort((a, b) => a.topRank - b.topRank)
  return groups
}

/**
 * Aggregate scores & open suggestions across screenshots, optionally applying an agent ranking payload
 * `{ ranked: [{ id, rank, benefitScore?, mergeMemberIds?, rationale? }] }`, persist ranks onto every
 * screenshot JSON record, and generate a disjoint file-owner dispatch plan for the top K items.
 */
export function aggregateAndPlan({
  storeRoot = DEFAULT_STORE_ROOT,
  pkg = 'all',
  roundId = null,
  top = 15,
  rankingPayload = null,
  outDir = null
}) {
  const records = loadScreenshotRecords(storeRoot, pkg)

  // Compute summary stats across models and factor questions
  const modelTotals = new Map()
  const factorTotals = new Map(RUBRIC_QUESTIONS.map((q) => [q.id, []]))
  const shotSummaries = []

  for (const rec of records) {
    const round =
      (roundId ? rec.rounds?.find((r) => r.roundId === roundId) : null) ?? rec.rounds?.[rec.rounds.length - 1]
    if (!round) continue
    const byModel = round.reviewsByModel ?? {}
    for (const [m, rev] of Object.entries(byModel)) {
      if (!modelTotals.has(m)) modelTotals.set(m, [])
      modelTotals.get(m).push(rev.scoreOutOf50)
      for (const q of rev.questions ?? []) {
        if (factorTotals.has(q.id)) factorTotals.get(q.id).push(q.score)
      }
    }
    shotSummaries.push({
      shotId: rec.shotId,
      pkg: rec.pkg,
      kind: rec.kind,
      url: rec.url,
      roundId: round.roundId,
      averageScoreOutOf50: round.averageScoreOutOf50 ?? rec.latestScoreOutOf50,
      scoresByModel: Object.fromEntries(Object.entries(byModel).map(([m, r]) => [m, r.scoreOutOf50])),
      openSuggestions: (rec.suggestions ?? []).filter((s) => s.status !== 'done').length
    })
  }

  const avg = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null)
  const overallScores = shotSummaries.map((s) => s.averageScoreOutOf50).filter((v) => typeof v === 'number')
  const envScores = shotSummaries
    .filter((s) => s.kind === 'environment')
    .map((s) => s.averageScoreOutOf50)
    .filter((v) => typeof v === 'number')
  const fgScores = shotSummaries
    .filter((s) => s.kind !== 'environment')
    .map((s) => s.averageScoreOutOf50)
    .filter((v) => typeof v === 'number')

  // Build open suggestion pool keyed by id, merging duplicates across models and linking shot references
  const pool = []
  const byId = new Map()
  for (const rec of records) {
    const shotScore = rec.latestScoreOutOf50 ?? 35
    for (const s of rec.suggestions ?? []) {
      if (s.status === 'done') continue
      const modelBoost = 1 + Math.max(0, (s.proposedByModels?.length ?? 1) - 1) * 0.28
      const lowScoreNeed = 1 + Math.max(0, 42 - shotScore) / 40
      const defaultScore = Math.round(s.expectedBenefit * modelBoost * lowScoreNeed * 100) / 100
      const entry = {
        ...s,
        shotScoreOutOf50: shotScore,
        affectedShotIds: [s.shotId],
        memberSuggestionIds: [s.id],
        defaultScore,
        rankingRationale: null
      }
      pool.push(entry)
      byId.set(s.id, entry)
    }
  }

  let rankedItems = []
  if (rankingPayload && Array.isArray(rankingPayload.ranked) && rankingPayload.ranked.length > 0) {
    const consumed = new Set()
    const ordered = [...rankingPayload.ranked].sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999))
    for (const rItem of ordered) {
      const primary = byId.get(rItem.id)
      if (!primary || consumed.has(primary.id)) continue
      consumed.add(primary.id)
      const affected = new Set(primary.affectedShotIds)
      const members = new Set(primary.memberSuggestionIds)
      const files = new Set(primary.targetFiles)
      const models = new Set(primary.proposedByModels ?? [])

      for (const mid of rItem.mergeMemberIds ?? []) {
        const extra = byId.get(mid)
        if (!extra || consumed.has(mid)) continue
        consumed.add(mid)
        for (const sid of extra.affectedShotIds) affected.add(sid)
        for (const msid of extra.memberSuggestionIds) members.add(msid)
        for (const f of extra.targetFiles) files.add(f)
        for (const m of extra.proposedByModels ?? []) models.add(m)
      }

      if (Array.isArray(rItem.targetFiles) && rItem.targetFiles.length > 0) {
        for (const f of rItem.targetFiles) files.add(f)
      }

      rankedItems.push({
        ...primary,
        title: rItem.title || primary.title,
        targetFiles: [...files].sort(),
        affectedShotIds: [...affected].sort(),
        memberSuggestionIds: [...members].sort(),
        proposedByModels: [...models].sort(),
        benefitScore: rItem.benefitScore ?? primary.defaultScore,
        rankingRationale: rItem.rationale ?? null
      })
    }
    // Append any unranked remaining items deterministically after the ranked ones
    const unranked = pool
      .filter((x) => !consumed.has(x.id))
      .sort((a, b) => b.defaultScore - a.defaultScore || a.effort - b.effort)
    rankedItems = [...rankedItems, ...unranked]
  } else {
    rankedItems = [...pool].sort((a, b) => b.defaultScore - a.defaultScore || a.effort - b.effort)
  }

  rankedItems = rankedItems.map((item, idx) => ({ ...item, rank: idx + 1 }))
  const topItems = rankedItems.slice(0, top)
  const groups = groupSuggestionsByFile(topItems)

  // Persist rank + fileGroup back onto EVERY screenshot record so #16..#N stay organized with their screenshot
  const rankByMemberId = new Map()
  for (const item of rankedItems) {
    for (const mid of item.memberSuggestionIds) {
      rankByMemberId.set(mid, {
        rank: item.rank,
        mergedIntoId: item.id === mid ? null : item.id
      })
    }
  }
  const groupByMemberId = new Map()
  for (const g of groups) {
    for (const mid of g.suggestionIds) groupByMemberId.set(mid, g.groupId)
  }

  const touchedPkgs = new Set()
  for (const rec of records) {
    let changed = false
    for (const s of rec.suggestions ?? []) {
      if (s.status === 'done') continue
      const meta = rankByMemberId.get(s.id)
      const gid = groupByMemberId.get(s.id) ?? null
      if (meta && (s.rank !== meta.rank || s.fileGroup !== gid || s.mergedIntoId !== meta.mergedIntoId)) {
        s.rank = meta.rank
        s.fileGroup = gid
        s.mergedIntoId = meta.mergedIntoId
        changed = true
      }
    }
    if (changed && rec._recordPath) {
      const copy = { ...rec }
      delete copy._recordPath
      writeJson(rec._recordPath, copy)
      touchedPkgs.add(rec.pkg)
    }
  }
  for (const p of touchedPkgs) updatePackageHistory(storeRoot, p)

  const summary = {
    generatedAt: new Date().toISOString(),
    scope: pkg,
    roundId: roundId ?? 'latest',
    totalShots: shotSummaries.length,
    overallAverageOutOf50: avg(overallScores),
    environmentAverageOutOf50: avg(envScores),
    foregroundAverageOutOf50: avg(fgScores),
    averageByModel: Object.fromEntries([...modelTotals.entries()].map(([m, arr]) => [m, avg(arr)])),
    averageByQuestion: RUBRIC_QUESTIONS.map((q) => ({
      id: q.id,
      factor: q.factor,
      averageOutOf5: avg(factorTotals.get(q.id) ?? [])
    })),
    openBacklogCount: rankedItems.length,
    topSelectedCount: topItems.length,
    workGroupCount: groups.length
  }

  const dest = outDir ?? (pkg === 'all' ? storeRoot : join(packageDir(storeRoot, pkg), 'rounds', roundId ?? 'latest'))

  const backlogOut = {
    summary,
    shots: shotSummaries.sort((a, b) => (a.averageScoreOutOf50 ?? 50) - (b.averageScoreOutOf50 ?? 50)),
    rankedBacklog: rankedItems
  }
  const dispatchPlanOut = {
    summary,
    topCount: topItems.length,
    groups
  }

  writeJson(join(dest, 'ranked-backlog.json'), backlogOut)
  writeJson(join(dest, 'dispatch-plan.json'), dispatchPlanOut)
  writeFileSync(join(dest, 'REPORT.md'), formatMarkdownReport(summary, shotSummaries, rankedItems, groups), 'utf8')

  return { summary, shotSummaries, rankedItems, groups, outDir: dest }
}

function formatMarkdownReport(summary, shots, ranked, groups) {
  const lines = [
    `# Photorealism Review Report (${summary.scope} · ${summary.roundId})`,
    '',
    `- **Shots Reviewed:** ${summary.totalShots}`,
    `- **Overall Average:** **${summary.overallAverageOutOf50 ?? 'n/a'} / 50** (Environments: ${summary.environmentAverageOutOf50 ?? 'n/a'}/50 · Foreground: ${summary.foregroundAverageOutOf50 ?? 'n/a'}/50)`,
    `- **By Model:** ${
      Object.entries(summary.averageByModel)
        .map(([m, v]) => `\`${m}\`: **${v}/50**`)
        .join(' · ') || 'none'
    }`,
    `- **Open Suggestion Backlog:** ${summary.openBacklogCount} total (Top ${summary.topSelectedCount} grouped into ${summary.workGroupCount} conflict-free parallel file groups)`,
    '',
    '## Rubric Factor Averages (out of 5)',
    '',
    '| # | Factor | Avg / 5 |',
    '|---|---|---|',
    ...summary.averageByQuestion.map((q, i) => `| ${i + 1} | ${q.factor} | **${q.averageOutOf5 ?? 'n/a'}** |`),
    '',
    '## Lowest-Scoring Shots First',
    '',
    '| Shot ID | Kind | Avg / 50 | Models | Open Suggestions |',
    '|---|---|---|---|---|',
    ...[...shots]
      .sort((a, b) => (a.averageScoreOutOf50 ?? 50) - (b.averageScoreOutOf50 ?? 50))
      .map((s) => {
        const ms = Object.entries(s.scoresByModel)
          .map(([m, v]) => `${m}: ${v}`)
          .join(', ')
        return `| \`${s.shotId}\` | ${s.kind} | **${s.averageScoreOutOf50 ?? 'n/a'}** | ${ms} | ${s.openSuggestions} |`
      }),
    '',
    `## Top ${summary.topSelectedCount} Parallel Work Groups (Grouped by Modified Files)`,
    ''
  ]

  for (const g of groups) {
    lines.push(`### \`${g.groupId}\` (${g.suggestions.length} suggestion(s))`)
    lines.push(`- **Files:** ${g.targetFiles.map((f) => `\`${f}\``).join(', ')}`)
    for (const s of g.suggestions) {
      lines.push(
        `- **#${s.rank}** \`${s.id}\` [${s.category}, benefit ${s.expectedBenefit}/10, effort ${s.effort}/5] — **${s.title}** (shots: ${s.affectedShotIds.map((id) => `\`${id}\``).join(', ')})`
      )
    }
    lines.push('')
  }

  const remaining = ranked.slice(summary.topSelectedCount)
  if (remaining.length > 0) {
    lines.push(`## Remaining Stored Backlog (#${summary.topSelectedCount + 1}–#${ranked.length})`)
    lines.push('All remaining items stay saved in `.scratch/photorealism/packages/<pkg>/screenshots/<shot>.json`:')
    lines.push('')
    for (const s of remaining.slice(0, 40)) {
      lines.push(
        `- **#${s.rank}** \`${s.shotId}\` [${s.category}, benefit ${s.expectedBenefit}/10] — ${s.title} (${s.targetFiles.join(', ')})`
      )
    }
    if (remaining.length > 40) lines.push(`- … and ${remaining.length - 40} more in \`ranked-backlog.json\`.`)
    lines.push('')
  }

  return lines.join('\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (name, def = null) => {
    const idx = args.indexOf(`--${name}`)
    return idx !== -1 ? args[idx + 1] : def
  }
  const has = (name) => args.includes(`--${name}`)
  const pkg = has('all') ? 'all' : flag('package', 'all')
  const roundId = flag('round', null)
  const top = Number(flag('top', '15'))
  const storeRoot = flag('store', DEFAULT_STORE_ROOT)
  const rankPath = flag('apply-ranking', null)
  const rankingPayload = rankPath && existsSync(rankPath) ? readJson(rankPath, null) : null
  const outDir = flag('out', null)

  const res = aggregateAndPlan({ storeRoot, pkg, roundId, top, rankingPayload, outDir })
  console.log(
    `aggregate: ${res.summary.totalShots} shots (avg ${res.summary.overallAverageOutOf50 ?? 'n/a'}/50), ${res.summary.openBacklogCount} open suggestions -> top ${res.summary.topSelectedCount} in ${res.groups.length} disjoint file group(s) -> ${res.outDir}`
  )
}
